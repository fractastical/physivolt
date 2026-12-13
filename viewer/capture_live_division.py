from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from xml.etree import ElementTree as ET

source = Path(sys.argv[1])
output = Path(sys.argv[2])
output.mkdir(parents=True, exist_ok=True)
root = Path(tempfile.mkdtemp(prefix="physicell-division-window."))
shutil.copytree(source, root, dirs_exist_ok=True, ignore=shutil.ignore_patterns(
    "run", "output", "run.log", "compile.log", ".git",
))
raw = root / "positions.txt"
main = root / "main.cpp"
core = root / "core/PhysiCell_cell.cpp"

def replace(path, anchor, text):
    existing = path.read_text()
    assert existing.count(anchor) == 1, (path, anchor)
    path.write_text(existing.replace(anchor, text))

replace(main, "#include <fstream>", "#include <fstream>\n#include <iomanip>")
signature = "int main( int argc, char* argv[] )"
replace(main, signature, r'''
namespace PhysiCell {
void division_window_frame(const char* label)
{
    static std::ofstream out("positions.txt");
    out << std::setprecision(15) << "FRAME " << label << ' ' << PhysiCell_globals.current_time << '\n';
    for (auto* cell : *all_cells)
    {
        if (cell->type != 0) continue;
        out << cell->ID << ' ' << cell->position[0] << ' ' << cell->position[1]
            << ' ' << cell->position[2] << ' ' << cell->phenotype.geometry.radius << '\n';
    }
    out.flush();
}
}
''' + "\n" + signature)
update = "((Cell_Container *)microenvironment.agent_container)->update_all_cells( PhysiCell_globals.current_time );"
replace(main, update, update + """
            if (PhysiCell_globals.current_time >= 65.65 && PhysiCell_globals.current_time <= 66.36)
                division_window_frame("sample");
""")
split = "Cell* Cell::divide( )\n{"
replace(core, split, '''extern void division_window_frame(const char* label);

''' + split + '''
    const bool observe_split = ID == 165 && std::abs(PhysiCell_globals.current_time - 66.0) < 0.001;
    if (observe_split) division_window_frame("before");
''')
callback = "if( this->functions.cell_division_function )"
replace(core, callback, '''if (observe_split) division_window_frame("after");

    ''' + callback)
run = root / "run"
run.mkdir()
cfg = ET.parse(root / "config/migration.xml")
cfg.find("overall/max_time").text = "66.4"
cfg.find("save/folder").text = str(run)
cfg.write(root / "config/division-window.xml")
with (output / "physicell-build.log").open("w") as log:
    subprocess.run(["make", "-j", "2"], cwd=root, stdout=log, stderr=subprocess.STDOUT, check=True)
with (output / "physicell-run.log").open("w") as log:
    subprocess.run(["./cancer_immune_3D", "config/division-window.xml"], cwd=root, stdout=log, stderr=subprocess.STDOUT, check=True)
shutil.copyfile(raw, output / "physicell-geometry.txt")
print(root)