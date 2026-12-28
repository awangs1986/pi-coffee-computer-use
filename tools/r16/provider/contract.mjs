import profile from './profile.mjs';
export const release=Object.freeze({protocol:1,assistant:'0.16.0-rc.1',driver:'0.84.1',...profile});
const tools=[
 {name:'status',required:[],fields:[],effect:'local'},
 {name:'inspect',required:['window'],fields:['window','query','offset','image','region','requestControl'],effect:'observe'},
 {name:'run',required:['base','steps'],fields:['base','steps'],effect:'write'}
];
export function describe(){return structuredClone({release,tools})}
export function identifier(value){
 return typeof value==='string'&&!!value.trim()&&value.length<=256&&!/[\0\r\n]/.test(value);
}
