"""The `plotcall` command.

    plotcall                 run the app on this computer (same as `plotcall run`)
    plotcall batches ...     cut a table of points into batches
    plotcall rounds ...      collect labels and report on a round
    plotcall evidence ...    prepare annual Sentinel-2 values and reference maps
    plotcall chips ...       prepare the strip of yearly images
    plotcall dense ...       prepare every clear observation
    plotcall wayback ...     prepare archive capture dates

Add --help after any of them for its options. `evidence`, `chips` and `dense`
need the `bake` extra and an Earth Engine account.
"""
from __future__ import annotations

import sys
from importlib import import_module

COMMANDS = {
    "run": "server",
    "batches": "build_label_batches",
    "rounds": "label_rounds",
    "evidence": "build_batch_evidence",
    "chips": "build_batch_chips",
    "dense": "build_batch_dense",
    "wayback": "build_batch_wayback",
}


def main(argv: list[str] | None = None) -> None:
    args = list(sys.argv[1:] if argv is None else argv)
    if args and args[0] in ("-h", "--help", "help"):
        print(__doc__.strip())
        return
    if args and args[0] == "--version":
        from . import __version__
        print(f"plotcall {__version__}")
        return
    # `plotcall --port 8010` runs the app.
    name = args.pop(0) if args and not args[0].startswith("-") else "run"
    if name not in COMMANDS:
        raise SystemExit(f"plotcall: no command '{name}'. There is: {', '.join(COMMANDS)}")
    # Class names can hold letters a Windows console or a redirect cannot write.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")
    # Each command reads sys.argv itself, and shows this name in its --help.
    sys.argv = [f"plotcall {name}", *args]
    import_module(f".{COMMANDS[name]}", __package__).main()
