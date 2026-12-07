export function rpc(name:string, params?:Record<string,unknown>):Promise<any>
export function manual<T>(fn:()=>Promise<T>):Promise<T>
export function flush(name?:string):Promise<void>
export function editProject(fn:()=>Promise<void>):Promise<void>
export function exportFigure(options:Record<string,unknown>):Promise<any>
export function api(name:string, params?:Record<string,unknown>):Promise<any>
export function detail(title:string,text:string):void
export function panelState():{ready:boolean;blocked:boolean;busy:boolean;revision:number;workspace:string;saved:string}
export function projectTitle():string|undefined
