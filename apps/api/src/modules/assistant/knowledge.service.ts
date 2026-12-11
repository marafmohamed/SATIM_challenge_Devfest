import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/**
 * Simple RAG data pool: the Markdown files in `apps/api/knowledge/`.
 *
 * Each file is split on `##` headings into chunks, and the chunks are ranked
 * with BM25 (keyword relevance), all in memory. No embeddings, no extra
 * dependency, deterministic results. Teammates teach the assistant by editing
 * the Markdown files; the API reloads them at start.
 */

export interface KnowledgeDoc {
  id: string;
  title: string;
  topic: string;
  /** App page this doc describes (`overview`, `forecasts`...), if any. */
  page?: string;
  /** The doc text (trimmed), used as the page description in prompts. */
  summary: string;
}

export interface KnowledgeHit {
  /** `<doc id>#<section slug>` */
  id: string;
  docId: string;
  title: string;
  section: string;
  text: string;
  score: number;
}

interface Chunk {
  id: string;
  docId: string;
  title: string;
  section: string;
  text: string;
  terms: Map<string, number>;
  length: number;
}

const STOP_WORDS = new Set(
  (
    'a an and are as at be by can do does for from how i in is it its me my of on or our the this to what when where which who why will with you your ' +
    'au aux avec ce ces comment dans de des du elle en est et il je la le les leur ma mes mon ne nos notre nous on ou par pas pour quand que quel quelle quels qui sa se ses son sur ta un une vos votre vous'
  ).split(' '),
);

/** Small FR→EN safety net: the model is asked to search in English keywords. */
const SYNONYMS: Record<string, string> = {
  prevision: 'forecast', previsions: 'forecast', prevu: 'forecast', prevue: 'forecast',
  alerte: 'alert', alertes: 'alert', seuil: 'threshold', seuils: 'threshold',
  evenement: 'event', evenements: 'event', banque: 'bank', banques: 'bank',
  canal: 'channel', canaux: 'channel', pic: 'peak', pics: 'peak', modele: 'model',
  precision: 'accuracy', erreur: 'error', incertitude: 'uncertainty', validation: 'approval',
  valider: 'approve', approuver: 'approve', rejeter: 'reject', declarer: 'declare', declaration: 'declare',
  role: 'role', roles: 'role', utilisateur: 'user', operateur: 'operator', journal: 'audit',
  tableau: 'dashboard', bord: 'dashboard', calendrier: 'calendar', impact: 'impact', confidentialite: 'privacy',
  prive: 'private', privee: 'private', tpe: 'pos', gab: 'atm', dab: 'atm', carte: 'cards', cartes: 'cards',
  paiement: 'payment', paiements: 'payment', volume: 'volume', volumes: 'volume', horizon: 'horizon',
  assistant: 'assistant', ia: 'ai', aide: 'help', utiliser: 'use', page: 'page',
};

const K1 = 1.4;
const B = 0.75;

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word))
    .map((word) => SYNONYMS[word] ?? word)
    .map((word) => (word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word));
}

function slugify(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** `---\nkey: value\n---` front matter, flat strings only. */
function parseFrontMatter(raw: string): { meta: Record<string, string>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
  if (!match) return { meta: {}, body: raw };
  const meta: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const index = line.indexOf(':');
    if (index > 0) meta[line.slice(0, index).trim()] = line.slice(index + 1).trim().replace(/^["']|["']$/g, '');
  }
  return { meta, body: raw.slice(match[0].length) };
}

function findKnowledgeDir(): string | null {
  const candidates = [
    process.env.KNOWLEDGE_DIR,
    resolve(process.cwd(), 'knowledge'),
    resolve(process.cwd(), 'apps/api/knowledge'),
  ].filter((value): value is string => Boolean(value));
  // Walk up from the compiled file too (dist/... → api root).
  let dir = __dirname;
  for (let depth = 0; depth < 5; depth += 1) {
    candidates.push(join(dir, 'knowledge'));
    dir = dirname(dir);
  }
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

@Injectable()
export class KnowledgeService implements OnModuleInit {
  private readonly logger = new Logger(KnowledgeService.name);
  private chunks: Chunk[] = [];
  private docs = new Map<string, KnowledgeDoc>();
  private documentFrequency = new Map<string, number>();
  private averageLength = 1;

  onModuleInit(): void {
    this.load();
  }

  /** (Re)loads every `*.md` file of the knowledge folder. */
  load(): void {
    const dir = findKnowledgeDir();
    this.chunks = [];
    this.docs.clear();
    this.documentFrequency.clear();
    if (!dir) {
      this.logger.warn('Knowledge folder not found: the assistant answers without documentation.');
      return;
    }

    for (const file of readdirSync(dir).filter((name) => name.endsWith('.md')).sort()) {
      const docId = file.replace(/\.md$/, '');
      const { meta, body } = parseFrontMatter(readFileSync(join(dir, file), 'utf8'));
      const title = meta.title || docId;
      const sections = body.split(/^(?=##\s)/m).map((part) => part.trim()).filter(Boolean);
      // Whole doc (they are short), used as the page description in prompts.
      const summary = body.replace(/^#{1,6}\s+/gm, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1800);

      for (const part of sections) {
        const headingMatch = /^##\s+(.+)$/m.exec(part);
        const section = headingMatch && part.startsWith('##') ? headingMatch[1].trim() : title;
        const text = part
          .replace(/^#{1,6}\s+.*$/gm, (line) => line.replace(/^#+\s+/, ''))
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        if (!text) continue;
        const tokens = tokenize(`${title} ${section} ${text}`);
        const terms = new Map<string, number>();
        for (const token of tokens) terms.set(token, (terms.get(token) ?? 0) + 1);
        this.chunks.push({ id: `${docId}#${slugify(section)}`, docId, title, section, text, terms, length: tokens.length });
      }

      this.docs.set(docId, { id: docId, title, topic: meta.topic || 'general', page: meta.page || undefined, summary });
    }

    for (const chunk of this.chunks) {
      for (const term of chunk.terms.keys()) {
        this.documentFrequency.set(term, (this.documentFrequency.get(term) ?? 0) + 1);
      }
    }
    this.averageLength = this.chunks.reduce((sum, chunk) => sum + chunk.length, 0) / Math.max(1, this.chunks.length);
    this.logger.log(`Knowledge base: ${this.docs.size} documents, ${this.chunks.length} sections from ${dir}.`);
  }

  get size(): number {
    return this.chunks.length;
  }

  getDoc(id: string): KnowledgeDoc | undefined {
    return this.docs.get(id);
  }

  /** The doc that describes an app page (front matter `page:`). */
  getPageDoc(page: string): KnowledgeDoc | undefined {
    return [...this.docs.values()].find((doc) => doc.page === page);
  }

  /** BM25 ranking; `topic` narrows the search when it matches a doc topic. */
  search(query: string, options: { limit?: number; topic?: string } = {}): KnowledgeHit[] {
    const terms = [...new Set(tokenize(query))];
    if (!terms.length || !this.chunks.length) return [];
    const total = this.chunks.length;
    const pool = options.topic
      ? this.chunks.filter((chunk) => this.docs.get(chunk.docId)?.topic === options.topic)
      : this.chunks;

    const scored = (pool.length ? pool : this.chunks).map((chunk) => {
      let score = 0;
      for (const term of terms) {
        const frequency = chunk.terms.get(term);
        if (!frequency) continue;
        const df = this.documentFrequency.get(term) ?? 0;
        const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
        score += idf * ((frequency * (K1 + 1)) / (frequency + K1 * (1 - B + (B * chunk.length) / this.averageLength)));
      }
      return { chunk, score };
    });

    return scored
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, options.limit ?? 3)
      .map(({ chunk, score }) => ({
        id: chunk.id,
        docId: chunk.docId,
        title: chunk.title,
        section: chunk.section,
        text: chunk.text.length > 1200 ? `${chunk.text.slice(0, 1199)}…` : chunk.text,
        score: Math.round(score * 100) / 100,
      }));
  }
}
