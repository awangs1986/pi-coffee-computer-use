// A direct task may already name its only local document. This supplies a
// path witness only. Application discovery, grants and dispatch stay separate.
export function documentPath(text){
 if(typeof text!=='string'||text.length>8192||/[\r\n]/.test(text))return;
 const paths=[...text.matchAll(/[a-z]:\\/gi)];
 if(paths.length!==1)return;
 const at=paths[0].index??-1;
 const prefix=text.slice(0,at);
 const quote=/["“‘'`]+$/.exec(prefix)?.[0];
 const verb=quote?prefix.slice(0,-quote.length):prefix;
 if(!/(?:打开|修改|编辑|保存到|另存为|写入|保存|open|edit|save(?: as| to)?|write to)\s*$/i.test(verb))return;
 const tail=text.slice(at);
 const end=quote==='“'?'”':quote==='‘'?'’':quote;
 const path=end?tail.split(end,1)[0]:tail.split(/[，。！？,;；\s]/,1)[0];
 if(end&&!tail.includes(end)||!/^([A-Za-z]):\\[^:*?"<>|\x00-\x1f/]+\.[a-zA-Z0-9_+-]{1,32}$/.test(path))return;
 if(path.slice(3).split('\\').some(part=>!part||/[. ]$/.test(part)||/^(?:con|nul|aux|prn|lpt\d|com\d)(?:\.|$)/i.test(part)))return;
 if(/\.(?:exe|dll|msi|cmd|bat|ps1|vbs|vbe|com|cpl|js|jse|hta|scr|wsf|wsh|lnk|url|reg|pif)$/i.test(path))return;
 return path;
}
