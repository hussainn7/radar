import {
  BufferGeometry,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  type RawShaderMaterial,
} from "three";

export interface InstanceAttribute {
  name: string;
  size: number;
}

/** A strip or quad drawn once per instance from one interleaved buffer. */
export interface InstanceShape {
  /** Two values per vertex, read by the shader as `aCorner`. */
  corners: number[];
  index: number[];
}

/**
 * An instanced draw call whose data is written in place. Only growing beyond
 * the capacity allocates.
 */
export class InstanceLayer {
  readonly mesh: Mesh<BufferGeometry, RawShaderMaterial>;
  data: Float32Array;
  private readonly stride: number;
  private buffer: InstancedInterleavedBuffer;
  private capacity: number;

  constructor(
    private readonly shape: InstanceShape,
    private readonly attributes: readonly InstanceAttribute[],
    material: RawShaderMaterial,
    capacity: number,
    renderOrder: number,
  ) {
    this.stride = attributes.reduce((sum, { size }) => sum + size, 0);
    this.capacity = capacity;
    this.data = new Float32Array(capacity * this.stride);
    this.buffer = this.newBuffer();
    this.mesh = new Mesh(this.newGeometry(), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
  }

  /** Makes room for `count` instances and keeps what was written. */
  reserve(count: number): void {
    if (count <= this.capacity) return;
    while (this.capacity < count) this.capacity *= 2;
    const data = new Float32Array(this.capacity * this.stride);
    data.set(this.data);
    this.data = data;
    this.buffer = this.newBuffer();
    this.mesh.geometry.dispose();
    this.mesh.geometry = this.newGeometry();
  }

  offset(index: number): number {
    return index * this.stride;
  }

  /** Uploads the first `count` instances, which are then drawn. */
  commit(count: number): void {
    const geometry = this.mesh.geometry as InstancedBufferGeometry;
    geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, count * this.stride);
    this.buffer.needsUpdate = true;
  }

  private newBuffer(): InstancedInterleavedBuffer {
    const buffer = new InstancedInterleavedBuffer(this.data, this.stride);
    buffer.setUsage(DynamicDrawUsage);
    return buffer;
  }

  private newGeometry(): InstancedBufferGeometry {
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute(
      "aCorner",
      new Float32BufferAttribute(this.shape.corners, 2),
    );
    geometry.setIndex(this.shape.index);
    let offset = 0;
    for (const { name, size } of this.attributes) {
      geometry.setAttribute(
        name,
        new InterleavedBufferAttribute(this.buffer, size, offset),
      );
      offset += size;
    }
    return geometry;
  }
}
