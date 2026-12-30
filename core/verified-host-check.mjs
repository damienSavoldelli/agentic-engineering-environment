// Ephemeral Node loader for one verified JavaScript entry. Dependencies retain normal Node resolution;
// this binds the entry bytes, not its imported graph or the same-user operating-system boundary.
import { pathToFileURL } from 'node:url';

const hook = `let entry;
export function initialize(data){entry=data}
export function resolve(specifier,context,next){return !context.parentURL?{url:entry.url,shortCircuit:true}:next(specifier,context)}
export async function load(url,context,next){
if(url!==entry.url)return next(url,context);
const format=entry.url.endsWith('.mjs')?'module':entry.url.endsWith('.cjs')?'commonjs':(await next(url,context)).format;
if(!['module','commonjs'].includes(format))throw new Error('unsupported verified host entry format');
return {format,source:entry.source,shortCircuit:true};
}
`;
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const preload = url(`import {readFileSync} from 'node:fs';import {register} from 'node:module';
const data=JSON.parse(readFileSync(0,'utf8'));register(${JSON.stringify(url(hook))},{parentURL:import.meta.url,data});`);

export function verifiedHostEntry(file, bytes) {
  return { args: ['--import', preload, file], input: JSON.stringify({ url: pathToFileURL(file).href, source: bytes.toString('utf8') }) };
}

// Compatibility for callers of the original .mjs-only helper.
export const verifiedHostMjs = verifiedHostEntry;
