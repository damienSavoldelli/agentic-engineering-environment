// Ephemeral Node loader for one verified .mjs entry. Dependencies retain normal Node resolution;
// this binds the entry bytes, not its imported graph or the same-user operating-system boundary.
import { pathToFileURL } from 'node:url';

const hook = `let entry;
export function initialize(data){entry=data}
export function resolve(specifier,context,next){return !context.parentURL?{url:entry.url,shortCircuit:true}:next(specifier,context)}
export function load(url,context,next){return url===entry.url?{format:'module',source:entry.source,shortCircuit:true}:next(url,context)}
`;
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const preload = url(`import {readFileSync} from 'node:fs';import {register} from 'node:module';
const data=JSON.parse(readFileSync(0,'utf8'));register(${JSON.stringify(url(hook))},{parentURL:import.meta.url,data});`);

export function verifiedHostMjs(file, bytes) {
  return { args: ['--import', preload, file], input: JSON.stringify({ url: pathToFileURL(file).href, source: bytes.toString('utf8') }) };
}
