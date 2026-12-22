import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../provider/regions.mjs';

// A 150% DPI window on a secondary display left of and above the primary.
const visual={windowId:'window-a',windowX:-2170,windowY:-240,windowWidth:2460,windowHeight:1310,
  dpi:144,outputWidth:960,outputHeight:480,source:'wgc',seq:4,layout:'left',frame:'f4',
  captureBounds:{x:67,y:41,width:1920,height:960}};
const area={x:10,y:45,width:220,height:100};
test('a selection in a scaled inset maps to physical window pixels without adding the desktop origin or multiplying DPI twice',()=>{
  assert.deepEqual(api.windowRegion(visual,area),{x:87,y:131,width:440,height:200});
});

test('odd image sizes round the near and far edges outward without expanding past the cropped frame',()=>{
  // Last two columns and last row of a 3x3 image covering 10x8 physical pixels.
  const small={...visual,outputWidth:3,outputHeight:3,captureBounds:{x:17,y:23,width:10,height:8}};
  assert.deepEqual(api.windowRegion(small,{x:1,y:2,width:2,height:1}),{x:20,y:28,width:7,height:3});
  assert.deepEqual(api.windowRegion(small,{x:1,y:0,width:1,height:3}),{x:20,y:23,width:4,height:8});
});

test('an invalid source or an out-of-frame selection cannot silently become a whole-window request',()=>{
  for(const bad of [{outputWidth:0},{outputHeight:NaN},{windowWidth:100},{dpi:-1},{captureBounds:null},
      {captureBounds:{...visual.captureBounds,y:-10}},{captureBounds:{...visual.captureBounds,width:5000}}])
    assert.throws(()=>api.windowRegion({...visual,...bad},area),/invalid_visual/);
  for(const bad of [{x:0.25},{y:-1},{width:961},{x:950,width:11},{y:479,height:2},{height:0},{width:'2'}])
    assert.throws(()=>api.windowRegion(visual,{...area,...bad}),/invalid_region/);
});

test('a stale source frame cannot crop on a different window, monitor, scale, layout or sequence',()=>{
  assert.deepEqual(api.windowRegion(visual,area,structuredClone(visual)),{x:87,y:131,width:440,height:200});
  for(const change of [{windowId:'window-b'},{windowX:0},{windowY:0},{dpi:96},{windowWidth:2461},
    {seq:5},{source:'print'},{layout:'right'},{frame:'f5'},{outputWidth:975},
    {captureBounds:{...visual.captureBounds,x:21}}]){
    assert.throws(()=>api.windowRegion({...visual,...change},area,visual),/stale_frame/);
  }
  const moved={...visual,dpi:96,windowX:200,windowY:0,seq:5};
  assert.deepEqual(api.windowRegion(moved,area),{x:87,y:131,width:440,height:200});
});
