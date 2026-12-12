"""Build a ZIP with the compiled SATIM application and its Docker runtime files."""

import shutil
import subprocess
import tarfile
import tempfile
import time
from pathlib import Path, PurePosixPath
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent.parent
ARCHIVE = ROOT / "SATIM_Transaction_Forecast_Build.zip"
ARTIFACTS = {
    "api": ("dist", ("*.tsbuildinfo",)),
    "web": (".next", ("cache", "dev", "diagnostics", "trace", "trace-build", "turbopack")),
}
ARCHIVE_README = """# SATIM Transaction Forecast — production build

Requires Docker with Compose and internet access to install the locked dependencies.
Extract the official challenge pack into `student_pack_devFest/` alongside this file.

```sh
docker compose -f docker-compose.yml -f deploy/compose.jury.yml up --build --wait
```

Open <http://localhost:3000>. The login screen offers demo account shortcuts.
Use the sidebar replay to follow the AADL campaign from declaration to the
event-day comparison. Set `JURY_HTTP_PORT` if port 3000 is in use.

The web and API are already compiled. Docker installs runtime dependencies and
starts PostgreSQL, the API, the web app, the model service, and Caddy. The API
migrates and seeds PostgreSQL on the first start. AI is optional. Copy
`.env.example` to `.env` to configure your own provider keys and enable the AI flags.

```sh
docker compose -f docker-compose.yml -f deploy/compose.jury.yml down
```
"""


def run(*args, **kwargs):
    return subprocess.run(args, cwd=ROOT, check=True, **kwargs)


def build():
    run("docker", "build", "--tag", "satim-jury-build-api:local", "apps/api")
    run(
        "docker", "build", "--tag", "satim-jury-build-web:local",
        "--build-arg", "NEXT_PUBLIC_API_URL=/api",
        "--build-arg", "NEXT_PUBLIC_DATA_SOURCE=api", "apps/web",
    )


def copy_compiled_files(bundle, service, output_dir, exclusions):
    command = [
        "docker", "run", "--rm", "--network", "none", "--entrypoint", "tar",
        f"satim-jury-build-{service}:local", "-C", f"/app/{output_dir}",
        *(f"--exclude={item}" for item in exclusions), "-cf", "-", ".",
    ]
    with subprocess.Popen(command, cwd=ROOT, stdout=subprocess.PIPE) as stream:
        with tarfile.open(fileobj=stream.stdout, mode="r|") as output:
            for member in output:
                if not member.isfile():
                    continue
                target = PurePosixPath("apps", service, output_dir, member.name)
                with output.extractfile(member) as source, bundle.open(str(target), "w") as destination:
                    shutil.copyfileobj(source, destination)
        if stream.wait() != 0:
            raise RuntimeError(f"Could not read the {service} production build")


def package():
    tracked = run(
        "git", "ls-files", "-z", "--", "apps/api", "apps/web", "services/ml",
        stdout=subprocess.PIPE,
    ).stdout.decode().split("\0")

    with tempfile.TemporaryDirectory(prefix="satim-build-", dir=ROOT) as directory:
        temporary_zip = Path(directory) / "bundle.tmp"
        with ZipFile(temporary_zip, "w", compression=ZIP_DEFLATED, compresslevel=6) as bundle:
            bundle.writestr("README.md", ARCHIVE_README)
            for filename in ("docker-compose.yml", "deploy/compose.jury.yml", "deploy/Caddyfile", ".env.example"):
                bundle.write(ROOT / filename, filename)

            for filename in filter(None, tracked):
                path = ROOT / filename
                if filename in {"apps/api/Dockerfile", "apps/web/Dockerfile"}:
                    instructions = path.read_text(encoding="utf-8")
                    if instructions.count("RUN npm run build\n") != 1:
                        raise RuntimeError(f"Expected one build instruction in {filename}")
                    bundle.writestr(filename, instructions.replace("RUN npm run build\n", ""))
                elif filename in {"apps/api/.dockerignore", "apps/web/.dockerignore"}:
                    output_dir, _ = ARTIFACTS[path.parent.name]
                    rules = path.read_text(encoding="utf-8").splitlines()
                    bundle.writestr(filename, "\n".join(rule for rule in rules if rule.strip() != output_dir) + "\n")
                else:
                    bundle.write(path, filename)

            for service, (output_dir, exclusions) in ARTIFACTS.items():
                copy_compiled_files(bundle, service, output_dir, exclusions)

        with ZipFile(temporary_zip) as bundle:
            for filename in ("apps/api/dist/main.js", "apps/web/.next/BUILD_ID"):
                bundle.getinfo(filename)
            damaged_file = bundle.testzip()
            if damaged_file:
                raise RuntimeError(f"Damaged archive entry: {damaged_file}")
        if temporary_zip.stat().st_size >= 100 * 1024**2:
            raise RuntimeError("The build archive exceeds GitHub's regular file limit")
        for attempt in range(5):
            try:
                temporary_zip.replace(ARCHIVE)
                break
            except PermissionError as error:
                if getattr(error, "winerror", None) not in {5, 32} or attempt == 4:
                    raise
                time.sleep(0.25 * (attempt + 1))
    print(f"{ARCHIVE.name} ({ARCHIVE.stat().st_size / 1024**2:.1f} MiB)")


if __name__ == "__main__":
    build()
    package()
