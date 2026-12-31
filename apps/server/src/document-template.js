import JSZip from 'jszip';

const escapeXml=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const placeholderPattern=key=>new RegExp(`\\{\\{\\s*${String(key).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}\\s*\\}\\}`,'g');

function replaceAcrossTextRuns(xml,key,value){
  const pattern=placeholderPattern(key);
  while(true){
    const nodes=[],textPattern=/<(?:[\w.-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?t>/g;
    let match,offset=0;
    while((match=textPattern.exec(xml))){const contentStart=match.index+match[0].indexOf(match[1]);nodes.push({contentStart,contentEnd:contentStart+match[1].length,textStart:offset,textEnd:offset+match[1].length,content:match[1]});offset+=match[1].length;}
    const text=nodes.map(node=>node.content).join(''),matches=[...text.matchAll(pattern)],found=matches.at(-1);
    if(!found)return xml;
    const start=found.index,end=start+found[0].length,first=nodes.find(node=>start>=node.textStart&&start<node.textEnd),last=nodes.find(node=>end>node.textStart&&end<=node.textEnd);
    if(!first||!last)return xml;
    if(first===last){const localStart=start-first.textStart,localEnd=end-first.textStart;xml=xml.slice(0,first.contentStart+localStart)+value+xml.slice(first.contentStart+localEnd);continue;}
    const edits=[{start:first.contentStart+(start-first.textStart),end:first.contentEnd,value},{start:last.contentStart,end:last.contentStart+(end-last.textStart),value:''},...nodes.filter(node=>node.textStart>first.textStart&&node.textEnd<last.textEnd).map(node=>({start:node.contentStart,end:node.contentEnd,value:''}))].sort((a,b)=>b.start-a.start);
    for(const edit of edits)xml=xml.slice(0,edit.start)+edit.value+xml.slice(edit.end);
  }
}

export async function fillOfficeTemplate(content,extension,values={}) {
  if(!['docx','xlsx','pptx'].includes(extension))throw new Error('Template filling supports DOCX, XLSX and PPTX files.');
  const zip=await JSZip.loadAsync(content),prefix=extension==='docx'?'word/':extension==='xlsx'?'xl/':'ppt/';
  const files=Object.values(zip.files).filter(file=>!file.dir&&file.name.startsWith(prefix)&&file.name.endsWith('.xml'));
  for(const file of files){let xml=await file.async('string'),changed=false;for(const[key,value]of Object.entries(values)){const escaped=escapeXml(value),replaced=replaceAcrossTextRuns(xml.replace(placeholderPattern(key),escaped),key,escaped);if(replaced!==xml){xml=replaced;changed=true;}}if(changed)zip.file(file.name,xml);}
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:6}});
}
