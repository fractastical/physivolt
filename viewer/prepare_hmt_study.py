"""Render the published Figure 2A measurements as a local viewer fragment."""

import argparse
from collections import Counter
from decimal import Decimal
from hashlib import sha256
from html import escape
from pathlib import Path

from openpyxl import load_workbook


SHEET = "Fig2A, RT4-2 cells"
GROUPS = ("S1", "T4-2", "RT4-2")
DESCRIPTIONS = ("Non-neoplastic", "Malignant", "Partially reverted")
CONDITIONS = ("Control", "Furosemide")
VOLTAGE_BINS = range(-70, 1)


def read_observations(path):
    with path.open("rb") as source:
        workbook = load_workbook(source, data_only=True)
    try:
        sheet = workbook[SHEET]
        groups = tuple(sheet.cell(2, col).value for col in (1, 3, 5))
        conditions = tuple(str(sheet.cell(3, col).value).strip() for col in range(1, 7))
        if groups != tuple(f"{group} cells" for group in GROUPS) or conditions != CONDITIONS * 3:
            raise ValueError("Unexpected Figure 2A worksheet layout")
        readings = []
        ambiguous = []
        for column in sheet.iter_cols(min_row=4, min_col=1, max_col=6):
            values = []
            for cell in column:
                if cell.value is None:
                    continue
                if type(cell.value) in (int, float):
                    # The source column headings express magnitudes in -mV.
                    if -cell.value not in VOLTAGE_BINS:
                        raise ValueError(f"Unexpected voltage at {cell.coordinate}")
                    values.append(-int(cell.value))
                else:
                    ambiguous.append(f"{cell.coordinate} ({str(cell.value).strip()!r})")
            if not values:
                raise ValueError("A Figure 2A condition has no numeric measurements")
            readings.append(values)
    finally:
        workbook.close()
    return readings, ambiguous


def render_distribution(values, condition, max_count):
    counts = Counter(values)
    bars = []
    for voltage in VOLTAGE_BINS:
        count = counts[voltage]
        label = f"{voltage} mV · {count} entries"
        bars.append(f'<span title="{label}" style="height:{count / max_count:.2%}"></span>')
    summary = f"{Decimal(sum(values)) / len(values):.2f}".replace("-", "−")
    description = ", ".join(f"{voltage} mV: {count}" for voltage, count in sorted(counts.items()))
    return f"""
      <div class="distribution">
        <div><strong>{condition}</strong><span>{summary} mV mean · {len(values)} entries</span></div>
        <div class="hmt-histogram" role="img" aria-label="{escape(description)}">
          {''.join(bars)}
        </div>
        <div class="hmt-axis" aria-hidden="true"><span>−70</span><span>−35</span><span>0 mV</span></div>
      </div>"""


def render_study(readings, ambiguous, checksum):
    max_count = max(max(Counter(values).values()) for values in readings)
    cards = []
    for index, (group, description) in enumerate(zip(GROUPS, DESCRIPTIONS)):
        plots = "".join(
            render_distribution(values, condition, max_count)
            for condition, values in zip(CONDITIONS, readings[index * 2 : index * 2 + 2])
        )
        cards.append(f"<article><h3>{group}</h3><p>{description}</p>{plots}</article>")
    excluded = escape(", ".join(ambiguous)) if ambiguous else "none"
    entry_count = sum(map(len, readings))
    return f"""
  <section id="hmt-study" aria-labelledby="hmt-heading">
    <h2 id="hmt-heading">HMT-3522 · measured resting voltage</h2>
    <p>Urazaev et al. measured membrane potential with microelectrodes in 10-day 3D breast cultures.
      Each chart shows the distribution of values in one Figure 2A worksheet column.
      The bin width is 1 mV and the vertical scale is shared (0–{max_count} entries per bin).</p>
    <div class="hmt-groups">{''.join(cards)}</div>
    <p>These measurements describe groups. The worksheet has no cell coordinates, cell IDs,
      recording timestamps or culture-vessel labels. A row number does not establish a match before
      and after exposure. The 3D replay above uses simulated cells and voltages.</p>
    <details>
      <summary>Source and worksheet checks</summary>
      <p>Table S1, worksheet <code>{SHEET}</code>, columns A–F from row 4.
        {entry_count:,} numeric entries are shown. The reported magnitudes were converted to signed mV.
        Nonnumeric entries omitted: {excluded}.</p>
      <p>The figure caption reports 150 cells per condition across three vessels.
        Numeric worksheet counts range from {min(map(len, readings))} to {max(map(len, readings))}.
        The chart shows workbook counts and descriptive means without reproducing the paper’s statistics.</p>
      <p><a href="https://doi.org/10.1242/joces.260924">Paper and Figure 2A</a> ·
        <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC10651101/">Table S1 on PubMed Central</a></p>
      <p>Workbook SHA-256 <code>{checksum}</code></p>
    </details>
  </section>"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    parser.add_argument("fragment", type=Path)
    args = parser.parse_args()
    readings, ambiguous = read_observations(args.workbook)
    checksum = sha256(args.workbook.read_bytes()).hexdigest()
    html = render_study(readings, ambiguous, checksum)
    args.fragment.parent.mkdir(parents=True, exist_ok=True)
    args.fragment.write_text(html, encoding="utf-8")


if __name__ == "__main__":
    main()
