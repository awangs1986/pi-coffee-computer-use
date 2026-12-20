import {it,expect} from 'vitest';
import {desktopTools} from '../packages/desktop-runner/mcp.js';

it('offers incremental reads, bounded semantic routines and opt-in game controls through the two scoped tools',()=>{
 const tools=desktopTools('control');
 expect(tools.map(t=>t.name)).toEqual(['inspect','run']);
 expect(tools[0].inputSchema.properties).toHaveProperty('since');
 const schema=tools[1].inputSchema.properties;
 expect(schema).toHaveProperty('remember');
 expect(schema).toHaveProperty('routine');
 expect(schema).toHaveProperty('steps.items.properties.durationMs');
 expect(desktopTools('view').map(t=>t.name)).toEqual(['inspect']);
});

it('offers bounded window-relative pixels for inspect and run without changing the default',()=>{
 for(const tool of desktopTools('session').filter(t=>t.name!=='status')){
  expect(tool.inputSchema.properties).toMatchObject({region:{type:'object',additionalProperties:false,
   required:['x','y','width','height'],properties:{x:{minimum:0},height:{minimum:1}}}});
 }
 expect(desktopTools('view')[0].inputSchema.properties).toHaveProperty('region');
});
