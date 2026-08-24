"""Entry point: python -m pose_service --config config/config.json [more.json ...]

Multiple config files are deep-merged left-to-right, so
`--config config/config.json config/config.laptop.json` applies laptop
overrides on top of the base config.
"""

import argparse
import asyncio
import logging

from .config import load_config
from .main import run


def cli() -> None:
    parser = argparse.ArgumentParser(description="Bioluminescence pose service")
    parser.add_argument(
        "--config", nargs="+", default=["config/config.json"],
        help="JSON config file(s), merged left-to-right",
    )
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    cfg = load_config(args.config)
    try:
        asyncio.run(run(cfg))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    cli()
