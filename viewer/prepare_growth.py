"""Configure a bounded growth run from the stage-zero PhysiCell settings."""
import argparse
from pathlib import Path
from xml.etree import ElementTree as ET

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("initial_config", type=Path)
parser.add_argument("destination", type=Path)
parser.add_argument("--output", default="growth")
parser.add_argument("--hours", type=int, default=24)
parser.add_argument("--interval-hours", type=int, default=3)
args = parser.parse_args()
if args.hours < 1 or args.interval_hours < 1 or args.hours % args.interval_hours:
    parser.error("Use a positive duration that is a multiple of the snapshot interval.")
tree = ET.parse(args.initial_config)
settings = {
    "overall/max_time": str(args.hours * 60),
    "save/full_data/interval": str(args.interval_hours * 60),
    "save/full_data/enable": "true",
    "save/folder": args.output,
}
for axis in "xyz":
    settings["domain/" + axis + "_min"] = "-180"
    settings["domain/" + axis + "_max"] = "180"
for key, value in settings.items():
    tree.find(key).text = value
tree.write(args.destination, encoding="utf-8", xml_declaration=True)
