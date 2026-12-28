/**
 * Smooth normals for an indexed mesh, as in three's `computeVertexNormals`.
 * Works on the raw arrays, which is several times faster and matters for
 * ribbons that move every frame.
 * @param {Float32Array} positions
 * @param {ArrayLike<number>} indices
 * @param {Float32Array} [out]
 * @returns {Float32Array}
 */
export function vertexNormals(positions, indices, out) {
  const normals = out ? out.fill(0) : new Float32Array(positions.length)
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3
    const b = indices[t + 1] * 3
    const c = indices[t + 2] * 3
    const ax = positions[a]
    const ay = positions[a + 1]
    const az = positions[a + 2]
    const ux = positions[b] - ax
    const uy = positions[b + 1] - ay
    const uz = positions[b + 2] - az
    const vx = positions[c] - ax
    const vy = positions[c + 1] - ay
    const vz = positions[c + 2] - az
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    normals[a] += nx
    normals[a + 1] += ny
    normals[a + 2] += nz
    normals[b] += nx
    normals[b + 1] += ny
    normals[b + 2] += nz
    normals[c] += nx
    normals[c + 1] += ny
    normals[c + 2] += nz
  }
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i]
    const y = normals[i + 1]
    const z = normals[i + 2]
    const scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1)
    normals[i] = x * scale
    normals[i + 1] = y * scale
    normals[i + 2] = z * scale
  }
  return normals
}
