// Bucket contacts by the maximum possible contact distance. Compare neighboring
// buckets, then apply the same radius cutoff as the small exhaustive solver.
export function spatialContacts(cells, factor) {
  const width = 2 * factor * Math.max(...cells.map(({ radius }) => radius));
  const buckets = new Map();
  const key = (x, y, z) => x + "," + y + "," + z;
  for (const [index, cell] of cells.entries()) {
    const [x, y, z] = cell.xyz.map((coordinate) => Math.floor(coordinate / width));
    const lookup = key(x, y, z);
    if (!buckets.has(lookup)) buckets.set(lookup, { x, y, z, indices: [] });
    buckets.get(lookup).indices.push(index);
  }
  const edges = [];
  function add(i, j) {
    const { xyz: [x, y, z], radius } = cells[i];
    const { xyz: [a, b, c], radius: neighborRadius } = cells[j];
    if ((x - a)**2 + (y - b)**2 + (z - c)**2 <= (factor * (radius + neighborRadius))**2) {
      edges.push(i < j ? [i, j] : [j, i]);
    }
  }
  for (const { x, y, z, indices } of buckets.values()) {
    for (let i = 0; i < indices.length; i++) {
      for (let j = i + 1; j < indices.length; j++) add(indices[i], indices[j]);
    }
    for (let dx = 0; dx <= 1; dx++) {
      for (let dy = dx === 0 ? 0 : -1; dy <= 1; dy++) {
        for (let dz = dx === 0 && dy === 0 ? 1 : -1; dz <= 1; dz++) {
          const neighbor = buckets.get(key(x + dx, y + dy, z + dz));
          if (!neighbor) continue;
          for (const i of indices) for (const j of neighbor.indices) add(i, j);
        }
      }
    }
  }
  return edges.sort(([i, j], [a, b]) => i - a || j - b);
}
