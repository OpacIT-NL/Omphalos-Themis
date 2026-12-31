import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const pdfConvertibleExtensions = new Set(['doc','docx','odt','rtf','xls','xlsx','ods','csv','ppt','pptx','odp']);

export function pdfDocumentName(filename) {
  const parsed=path.parse(String(filename||'')),extension=parsed.ext.slice(1).toLowerCase();
  if(!pdfConvertibleExtensions.has(extension))throw Object.assign(new Error('PDF conversion supports Word, spreadsheet and presentation documents.'),{statusCode:400});
  const base=(parsed.name||'document').replace(/[^\p{L}\p{N}._ -]/gu,'_').slice(0,200)||'document';
  return{inputName:`${base}.${extension}`,outputName:`${base}.pdf`};
}

const runConverter=(executable,args,timeoutMs)=>new Promise((resolve,reject)=>{
  const child=spawn(executable,args,{shell:false,stdio:['ignore','pipe','pipe'],env:{...process.env,HOME:process.env.HOME}});
  let output='';
  const append=chunk=>{if(output.length<16000)output+=chunk.toString().slice(0,16000-output.length);};
  child.stdout.on('data',append);child.stderr.on('data',append);
  const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Object.assign(new Error('PDF conversion timed out.'),{statusCode:504}));},timeoutMs);
  child.once('error',error=>{clearTimeout(timer);reject(Object.assign(new Error(error.code==='ENOENT'?'The PDF converter is not installed on the Themis server. Configure DOCUMENT_PDF_CONVERTER_PATH.':`Could not start the PDF converter: ${error.message}`),{statusCode:503}));});
  child.once('close',code=>{clearTimeout(timer);if(code===0)resolve();else reject(Object.assign(new Error(`PDF conversion failed${output.trim()?`: ${output.trim()}`:'.'}`),{statusCode:422}));});
});

export async function convertDocumentToPdf({content,name,converterPath='libreoffice',timeoutMs=120000,maxBytes=10*1024*1024}) {
  if(!Buffer.isBuffer(content)||!content.length)throw Object.assign(new Error('The source document is empty.'),{statusCode:400});
  const names=pdfDocumentName(name),root=await mkdtemp(path.join(os.tmpdir(),'domino-pdf-'));
  try{
    const inputDirectory=path.join(root,'input'),outputDirectory=path.join(root,'output'),profileDirectory=path.join(root,'profile');
    await Promise.all([mkdir(inputDirectory),mkdir(outputDirectory),mkdir(profileDirectory)]);
    const inputPath=path.join(inputDirectory,names.inputName);
    await writeFile(inputPath,content,{mode:0o600});
    await runConverter(converterPath,[`-env:UserInstallation=${pathToFileURL(profileDirectory).href}`,'--headless','--convert-to','pdf','--outdir',outputDirectory,inputPath],timeoutMs);
    const files=(await readdir(outputDirectory)).filter(filename=>filename.toLowerCase().endsWith('.pdf'));
    if(files.length!==1)throw Object.assign(new Error('The converter did not produce exactly one PDF file.'),{statusCode:422});
    const converted=await readFile(path.join(outputDirectory,files[0]));
    if(!converted.length)throw Object.assign(new Error('The converted PDF is empty.'),{statusCode:422});
    if(converted.length>maxBytes)throw Object.assign(new Error(`The converted PDF exceeds the ${Math.floor(maxBytes/1024/1024)} MiB dossier file limit.`),{statusCode:413});
    return{content:converted,name:names.outputName,contentType:'application/pdf'};
  }finally{await rm(root,{recursive:true,force:true}).catch(()=>{});}
}
