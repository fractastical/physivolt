"""Make a short-run config for the upstream PhysiCell cancer-immune sample."""

import argparse
from pathlib import Path
from xml.etree import ElementTree as ET

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", type=Path)
parser.add_argument("destination", type=Path)
args = parser.parse_args()

tree = ET.parse(args.source)
for element, value in {
    "overall/max_time": "0.001",
    "parallel/omp_num_threads": "1",
    "save/SVG/enable": "false",
    "save/full_data/enable": "false",
    "user_parameters/tumor_radius": "90",
}.items():
    tree.find(element).text = value

parameters = tree.find('user_parameters')
legacy_seed = parameters.find('random_seed')
if legacy_seed is None:
    legacy_seed = ET.SubElement(parameters, 'random_seed', type='int', units='dimensionless')
legacy_seed.text = '713'

options = tree.find('options')
seed = options.find("random_seed")
if seed is None:
    seed = ET.SubElement(options, "random_seed")
seed.text = "713"
tree.write(args.destination, encoding="utf-8", xml_declaration=True)
