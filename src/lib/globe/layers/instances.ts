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

/** What to draw once per instance, and how. */
export interface InstanceShape {
  /** Two values per vertex, read by the shader as `aCorner`. */
  corners: number[];
  index: number[];
  material: RawShaderMaterial;
  renderOrder: number;
}

/**
 * Instanced draw calls, one per shape, that read the same data. It is written
 * in place: only growing beyond the capacity allocates.
 */
export class InstanceLayer {
  readonly meshes: Mesh<BufferGeometry, RawShaderMaterial>[];
  data: Float32Array;
  private readonly stride: number;
  private buffer: InstancedInterleavedBuffer;
  private capacity: number;

  constructor(
    private readonly shapes: readonly InstanceShape[],
    private readonly attributes: readonly InstanceAttribute[],
    capacity: number,
  ) {
    this.stride = attributes.reduce((sum, { size }) => sum + size, 0);
    this.capacity = capacity;
    this.data = new Float32Array(capacity * this.stride);
    this.buffer = this.newBuffer();
    this.meshes = shapes.map((shape) => {
      const mesh = new Mesh(this.newGeometry(shape), shape.material);
      mesh.frustumCulled = false;
      mesh.renderOrder = shape.renderOrder;
      return mesh;
    });
  }

  /** Makes room for `count` instances and keeps what was written. */
  reserve(count: number): void {
    if (count <= this.capacity) return;
    while (this.capacity < count) this.capacity *= 2;
    const data = new Float32Array(this.capacity * this.stride);
    data.set(this.data);
    this.data = data;
    this.buffer = this.newBuffer();
    this.meshes.forEach((mesh, i) => {
      mesh.geometry.dispose();
      mesh.geometry = this.newGeometry(this.shapes[i]!);
    });
  }

  offset(index: number): number {
    return index * this.stride;
  }

  /** Uploads the first `count` instances, which are then drawn. */
  commit(count: number): void {
    for (const mesh of this.meshes) {
      (mesh.geometry as InstancedBufferGeometry).instanceCount = count;
      mesh.visible = count > 0;
    }
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, count * this.stride);
    this.buffer.needsUpdate = true;
  }

  private newBuffer(): InstancedInterleavedBuffer {
    const buffer = new InstancedInterleavedBuffer(this.data, this.stride);
    buffer.setUsage(DynamicDrawUsage);
    return buffer;
  }

  private newGeometry(shape: InstanceShape): InstancedBufferGeometry {
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute(
      "aCorner",
      new Float32BufferAttribute(shape.corners, 2),
    );
    geometry.setIndex(shape.index);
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
