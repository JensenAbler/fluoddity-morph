import type { CameraFrame } from './camera.ts';
import { ENTITY_STRIDE } from '../particleSystem/layout.ts';
import code from './shaders/inspectPlayback.wgsl';

// One previous step and one display buffer, allocated only while following.
// Neither is bound by the physics shader. The display buffer remains the exact
// hit-test surface even after the world advances to prepare the next frame.
export class InspectPlayback {
  private readonly device: GPUDevice;
  private readonly shader: GPUShaderModule;
  private readonly compute: GPUComputePipeline;
  private readonly timing: GPUBuffer;
  private readonly previous: GPUBuffer;
  readonly displayed: GPUBuffer;
  private readonly group: GPUBindGroup;
  readonly source: GPUBuffer;
  readonly count: number;
  private savedStep = -1;
  private fieldPipeline?: GPURenderPipeline;
  private field?: GPUTexture;
  private fieldView?: GPUTextureView;
  private fields = new WeakMap<GPUTextureView, GPUBindGroup>();

  constructor(device: GPUDevice, frame: CameraFrame) {
    this.device = device;
    this.source = frame.entities;
    this.count = frame.entityCount;
    const size = this.count * ENTITY_STRIDE;
    this.timing = device.createBuffer({ label:'inspect-time', size:16, usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.previous = device.createBuffer({ label:'inspect-previous', size, usage:GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    this.displayed = device.createBuffer({ label:'inspect-display', size, usage:GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.shader = device.createShaderModule({label:'inspect-playback',code});
    this.compute = device.createComputePipeline({
      label:'inspect-playback', layout:'auto', compute:{module:this.shader,entryPoint:'interpolate'},
    });
    this.group = device.createBindGroup({
      layout:this.compute.getBindGroupLayout(0),
      entries:[this.timing,this.previous,this.source,this.displayed].map((buffer,binding)=>({binding,resource:{buffer}})),
    });
  }

  // Capture once per real update, after all readers of the previous pair.
  save(encoder:GPUCommandEncoder, step:number):void {
    this.savedStep = step;
    encoder.copyBufferToBuffer(this.source,0,this.previous,0,this.count*ENTITY_STRIDE);
  }

  // The first sample of a new target has no probe history. Read just its
  // earlier pose so the marker still lands on the exact displayed position
  // if, for example, the user paused between two updates before tapping.
  async earlierPose(index:number, step:number) {
    if (index<0 || index>=this.count || this.fraction(step,0)===1) return null;
    const staging = this.device.createBuffer({size:16,usage:GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ});
    try {
      const encoder = this.device.createCommandEncoder();
      encoder.copyBufferToBuffer(this.previous,index*ENTITY_STRIDE,staging,0,16);
      this.device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      const data = new Float32Array(staging.getMappedRange());
      return {step, pos:[data[0]!,data[1]!] as [number,number],vel:[data[2]!,data[3]!] as [number,number]};
    } finally {
      staging.unmap();
      staging.destroy();
    }
  }

  fraction(step:number, credit:number):number {
    return this.savedStep>0 && step===this.savedStep+1 ? Math.min(1,Math.max(0,credit)) : 1;
  }

  sample(encoder:GPUCommandEncoder, frame:CameraFrame, t:number, geometry:number,
         previousField:GPUTextureView|null):CameraFrame {
    if (t>=1) {
      encoder.copyBufferToBuffer(this.source,0,this.displayed,0,this.count*ENTITY_STRIDE);
      return {...frame,entities:this.displayed};
    }
    this.device.queue.writeBuffer(this.timing,0,new Float32Array([...frame.canvasSize,t,geometry]));
    const pass = encoder.beginComputePass({label:'inspect-playback'});
    pass.setPipeline(this.compute);
    pass.setBindGroup(0,this.group);
    pass.dispatchWorkgroups(Math.ceil(this.count/128));
    pass.end();
    const canvas = previousField ? this.trail(encoder,previousField,frame) : frame.canvas;
    return {...frame,entities:this.displayed,canvas};
  }

  private trail(encoder:GPUCommandEncoder, old:GPUTextureView, frame:CameraFrame):GPUTextureView {
    const device = this.device;
    if (!this.fieldPipeline) {
      const format = 'rg16float';
      this.fieldPipeline = device.createRenderPipeline({
        label:'inspect-flow',layout:'auto',primitive:{topology:'triangle-strip'},
        vertex:{module:this.shader,entryPoint:'fullscreen_vs'},
        fragment:{module:this.shader,entryPoint:'interpolate_field',targets:[{format}]},
      });
      this.field = device.createTexture({label:'inspect-flow',format,size:[...frame.canvasSize],
        usage:GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT});
      this.fieldView = this.field.createView();
    }
    let group = this.fields.get(frame.canvas);
    if (!group) {
      group = device.createBindGroup({layout:this.fieldPipeline.getBindGroupLayout(0),entries:[
        {binding:0,resource:{buffer:this.timing}},{binding:4,resource:old},{binding:5,resource:frame.canvas},
      ]});
      this.fields.set(frame.canvas,group);
    }
    const pass = encoder.beginRenderPass({label:'inspect-flow',colorAttachments:[
      {view:this.fieldView!,loadOp:'clear',clearValue:[0,0,0,0],storeOp:'store'},
    ]});
    pass.setPipeline(this.fieldPipeline);
    pass.setBindGroup(0,group);
    pass.draw(4);
    pass.end();
    return this.fieldView!;
  }

  destroy():void {
    this.previous.destroy();
    this.displayed.destroy();
    this.timing.destroy();
    this.field?.destroy();
  }
}
