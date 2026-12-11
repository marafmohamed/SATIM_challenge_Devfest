import { mockDataSource } from "./mock-generator";
import type { ConsoleDataSource } from "./types";

/**
 * Decoupled data source switch.
 * Today this serves deterministic mock data matching docs/API_CONTRACT.md.
 * Later, swap in `apiDataSource` when NEXT_PUBLIC_DATA_SOURCE=api without changing page components.
 */
export const dataSource: ConsoleDataSource = mockDataSource;

export * from "./types";
export { DEMO_STEPS, getDemoStepMeta } from "./mock-generator";
