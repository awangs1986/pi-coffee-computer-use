// A host that cannot deliver pictures must not advertise or request them.
// Treat the channel response as untrusted even if it ignored the request.
export const pixel=op=>['click','doubleClick','drag','scroll'].includes(op);
export function stripVisual(reply,reason){
 const r=reply.result;
 delete reply.image;
 delete r.frame;
 if(reason)r.imageReason=reason;
 if(r.capabilities)r.capabilities={...r.capabilities,image:false};
 if(Array.isArray(r.commands))r.commands=r.commands.filter(op=>!pixel(op));
 if(r.visual)r.visual={...r.visual,clickable:false,canWatch:false};
}
