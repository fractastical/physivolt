#!/bin/sh
# Copy PhysiVolt into a MathCancer/PhysiCell tree and register the spheroid sample.
# Usage: scripts/install-into-physicell.sh /path/to/PhysiCell
set -eu

if [ "$#" -ne 1 ]; then
  echo "usage: scripts/install-into-physicell.sh /path/to/PhysiCell" >&2
  exit 2
fi

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
DEST=$(CDPATH= cd -- "$1" && pwd)
PIN=$(tr -d '[:space:]' < "$ROOT/PHYSCELL_PIN")

if [ ! -f "$DEST/core/PhysiCell.h" ] || [ ! -f "$DEST/Makefile" ]; then
  echo "error: $DEST does not look like a PhysiCell tree" >&2
  exit 2
fi

HAVE=unknown
if git -C "$DEST" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  HAVE=$(git -C "$DEST" rev-parse HEAD)
fi

echo "PhysiVolt was written against MathCancer/PhysiCell development $PIN"
echo "This tree is at $HAVE"

cp -R "$ROOT/addons/PhysiVolt" "$DEST/addons/"
cp -R "$ROOT/sample_projects/bioelectric_spheroid" "$DEST/sample_projects/"
cp -R "$ROOT/user_projects/bioelectric_hypoxia" "$DEST/user_projects/"
cp -R "$ROOT/user_projects/bioelectric_epi_caf" "$DEST/user_projects/"

apply_patch() {
  file=$1
  patchfile=$2
  if grep -q '^bioelectric-spheroid-sample:' "$file"; then
    echo "already patched: $file"
    return 0
  fi
  patch -d "$DEST" -p1 < "$patchfile"
}

apply_patch "$DEST/Makefile" "$ROOT/patches/physicell-makefile.patch"
if [ -f "$DEST/sample_projects/Makefile-default" ]; then
  apply_patch "$DEST/sample_projects/Makefile-default" "$ROOT/patches/physicell-makefile-default.patch"
fi

echo "installed into $DEST"
echo "next, from that tree: make bioelectric-spheroid-sample && make"
