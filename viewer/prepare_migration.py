"""Prepare an illustrative, motile PhysiCell spheroid run in a disposable checkout."""

import argparse
from pathlib import Path
from xml.etree import ElementTree as ET


def configure(source, output):
    config = ET.parse(source)
    settings = {
        "overall/max_time": "1440",
        "overall/dt_diffusion": "0.05",
        "save/full_data/interval": "15",
        "save/full_data/enable": "true",
        "save/SVG/enable": "false",
        "save/folder": str(output),
        "parallel/omp_num_threads": "1",
        "user_parameters/random_seed": "713",
        "user_parameters/tumor_radius": "65",
    }
    for axis in "xyz":
        settings[f"domain/{axis}_min"] = "-180"
        settings[f"domain/{axis}_max"] = "180"
    for key, value in settings.items():
        config.find(key).text = value
    seed = config.find("options/random_seed")
    if seed is None:
        seed = ET.SubElement(config.find("options"), "random_seed")
    seed.text = "713"

    phenotype = config.find("cell_definitions/cell_definition[@ID='0']/phenotype")
    fields = {
        "mechanics/cell_cell_adhesion_strength": "0.35",
        "motility/speed": "0.30",
        "motility/persistence_time": "25",
        "motility/migration_bias": "0",
        "motility/options/enabled": "true",
        "motility/options/use_2D": "false",
    }
    for key, value in fields.items():
        phenotype.find(key).text = value

    field = ET.fromstring("""<variable name="acid load" units="arbitrary" ID="2">
      <physical_parameter_set>
        <diffusion_coefficient units="micron^2/min">450</diffusion_coefficient>
        <decay_rate units="1/min">0.02</decay_rate>
      </physical_parameter_set>
      <initial_condition units="arbitrary">0</initial_condition>
      <Dirichlet_boundary_condition units="arbitrary" enabled="true">0</Dirichlet_boundary_condition>
    </variable>""")
    config.find("microenvironment_setup").append(field)
    secretion = ET.fromstring("""<substrate name="acid load">
      <secretion_rate units="1/min">0</secretion_rate>
      <secretion_target units="substrate density">0</secretion_target>
      <uptake_rate units="1/min">0</uptake_rate>
      <net_export_rate units="total substrate/min">10</net_export_rate>
    </substrate>""")
    phenotype.find("secretion").append(secretion)
    return config


def instrument(path):
    source = path.read_text(encoding="utf-8")
    signature = "void create_cell_types( void )"
    callback = """static void record_spheroid_division(Cell* parent, Cell* child)
{
    std::cout << "SPHEROID_DIVISION " << PhysiCell_globals.current_time
              << ' ' << parent->ID << ' ' << child->ID << std::endl;
}

"""
    if "SPHEROID_DIVISION" in source:
        return
    initialize = "cell_defaults.functions.update_migration_bias = NULL;"
    if source.count(signature) != 1 or source.count(initialize) != 1:
        raise ValueError("Unexpected PhysiCell cancer-immune sample layout")
    source = source.replace(signature, callback + signature)
    source = source.replace(initialize, initialize +
                            "\n\tcell_defaults.functions.cell_division_function = record_spheroid_division;")
    path.write_text(source, encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    config = configure(args.checkout / "config/PhysiCell_settings.xml", args.output.resolve())
    config.write(args.checkout / "config/migration.xml", encoding="utf-8", xml_declaration=True)
    instrument(args.checkout / "custom_modules/cancer_immune_3D.cpp")
