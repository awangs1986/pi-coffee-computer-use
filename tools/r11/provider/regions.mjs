const extent=n=>Number.isInteger(n)&&n>0&&n<=32768;
const origin=n=>Number.isInteger(n)&&n>=0&&n<32768;
const inside=(box,w,h)=>!!box&&origin(box.x)&&origin(box.y)&&extent(box.width)&&extent(box.height)&&
  box.x+box.width<=w&&box.y+box.height<=h;

const geometry=['windowId','windowX','windowY','windowWidth','windowHeight','layout','monitorId',
  'dpi','outputWidth','outputHeight','frame','seq','source'];

// Select a new inspect crop. Click coordinates stay in the returned image.
export function windowRegion(visual,selection,previous) {
  const {captureBounds:b,outputWidth:w,outputHeight:h,windowWidth,windowHeight,dpi}=visual??{};
  if(![w,h,windowWidth,windowHeight,dpi].every(extent)||!inside(b,windowWidth,windowHeight))
    throw Error('invalid_visual');
  if(previous!==undefined&&(geometry.some(key=>visual[key]!==previous?.[key])||
      ['x','y','width','height'].some(key=>b[key]!==previous?.captureBounds?.[key])))
    throw Error('stale_frame');
  if(!inside(selection,w,h))throw Error('invalid_region');
  const {x,y,width,height}=selection;
  const left=Math.floor(x*b.width/w),top=Math.floor(y*b.height/h);
  return {
    x:b.x+left,y:b.y+top,
    width:Math.ceil((x+width)*b.width/w)-left,
    height:Math.ceil((y+height)*b.height/h)-top,
  };
}
