"""Command-line entry point: parse YAML and dispatch to the runner."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import yaml

from .config import ExperimentConfig
from .runner import run_experiment


def load_configs(yaml_path: Path) -> list[ExperimentConfig]:
    data = yaml.safe_load(yaml_path.read_text())
    if isinstance(data, dict) and "experiments" in data:
        items = data["experiments"]
    elif isinstance(data, list):
        items = data
    else:
        raise SystemExit(
            "YAML must be a list of experiments or a dict with 'experiments' key"
        )
    return [ExperimentConfig(**item) for item in items]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="benchmark2048")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_run = sub.add_parser("run", help="Run experiments from a YAML file")
    p_run.add_argument("config", type=Path)

    p_serve = sub.add_parser("serve", help="Run the FastAPI dashboard server")
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=8000)
    p_serve.add_argument("--reload", action="store_true",
                         help="Enable uvicorn auto-reload (development only)")

    args = parser.parse_args(argv)

    if args.cmd == "run":
        configs = load_configs(args.config)
        for cfg in configs:
            print(f"\n=== experiment: {cfg.name} ({cfg.model}) ===")
            run_experiment(cfg)
        print("\nDone. Launch the web app with:")
        print("  uv run benchmark2048 serve")
        return 0

    if args.cmd == "serve":
        import uvicorn
        uvicorn.run(
            "benchmark_2048.api:app",
            host=args.host,
            port=args.port,
            reload=args.reload,
        )
        return 0

    return 1


if __name__ == "__main__":
    sys.exit(main())
