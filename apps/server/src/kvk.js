const companyNumber=value=>{
  const clean=String(value||'').replace(/\s/g,'');
  if(!/^\d{8}$/.test(clean))throw Object.assign(new Error('A KvK number must contain exactly 8 digits.'),{statusCode:400});
  return clean;
};

const cleanPart=value=>String(value??'').trim().replace(/\s+/g,' ');

export function formatKvkAddress(value={}) {
  const address=value.binnenlandsAdres||value;
  if(value.buitenlandsAdres){const foreign=value.buitenlandsAdres;return[cleanPart(foreign.straatHuisnummer),cleanPart(foreign.postcodeWoonplaats),cleanPart(foreign.land)].filter(Boolean).join('\n');}
  if(address.volledigAdres)return cleanPart(address.volledigAdres).replace(/\s+(?=\d{4}\s?[A-Z]{2}\b)/i,'\n');
  const street=[cleanPart(address.straatnaam),cleanPart(address.huisnummer),cleanPart(address.huisletter),cleanPart(address.huisnummerToevoeging)].filter(Boolean).join(' ');
  const locality=[cleanPart(address.postcode),cleanPart(address.plaats)].filter(Boolean).join(' ');
  const country=cleanPart(address.land);
  return[street||cleanPart(address.straatHuisnummer),locality||cleanPart(address.postcodeWoonplaats),country&&country.toLowerCase()!=='nederland'?country:''].filter(Boolean).join('\n');
}

const upstreamError=(response,payload)=>{
  if(response.status===404)return Object.assign(new Error('No company was found in the KvK Handelsregister.'),{statusCode:404});
  if(response.status===429)return Object.assign(new Error('The KvK request limit has been reached. Try again later.'),{statusCode:503});
  if([401,403].includes(response.status))return Object.assign(new Error('The configured KvK API key was rejected.'),{statusCode:502});
  const detail=payload?.fout?.[0]?.omschrijving||payload?.detail;
  return Object.assign(new Error(detail?`KvK lookup failed: ${String(detail).slice(0,300)}`:'The KvK Handelsregister is temporarily unavailable.'),{statusCode:502});
};

export function createKvkService(config,{fetchImpl=globalThis.fetch}={}) {
  const apiKey=config.kvkApiKey,baseUrl=`https://api.kvk.nl/${config.kvkApiEnvironment==='test'?'test/':''}api`,timeoutMs=config.kvkApiTimeoutMs||10000;
  const request=async(path,parameters={})=>{
    if(!apiKey)throw Object.assign(new Error('KvK lookup is not configured. Set KVK_API_KEY on the Themis server.'),{statusCode:503});
    const url=new URL(`${baseUrl}${path}`);for(const[key,value]of Object.entries(parameters))if(value!=null&&value!=='')url.searchParams.append(key,String(value));
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
    try{
      const response=await fetchImpl(url,{headers:{accept:'application/json',apikey:apiKey},signal:controller.signal});
      let payload;try{payload=await response.json();}catch{payload=null;}
      if(!response.ok)throw upstreamError(response,payload);
      return payload;
    }catch(error){if(error?.name==='AbortError')throw Object.assign(new Error('The KvK lookup timed out.'),{statusCode:504});if(error?.statusCode)throw error;throw Object.assign(new Error('Could not securely connect to the KvK Handelsregister.'),{statusCode:502,cause:error});}
    finally{clearTimeout(timer);}
  };
  return {
    configured:Boolean(apiKey),
    async search(query){
      const clean=String(query||'').trim();if(clean.length<2||clean.length>200)throw Object.assign(new Error('Enter at least 2 and at most 200 characters.'),{statusCode:400});
      const parameters=/^\d{8}$/.test(clean.replace(/\s/g,''))?{kvkNummer:clean.replace(/\s/g,'')}:{naam:clean};
      const payload=await request('/v2/zoeken',{...parameters,resultatenPerPagina:20,inclusiefInactieveRegistraties:false});
      return{total:Number(payload?.totaal||0),results:(payload?.resultaten||[]).map(item=>({kvkNumber:item.kvkNummer,name:item.naam||'',branchNumber:item.vestigingsnummer||'',type:item.type||'',active:!['nee','false','0'].includes(String(item.actief??'Ja').toLowerCase()),address:formatKvkAddress(item.adres||{})})).filter(item=>/^\d{8}$/.test(item.kvkNumber||''))};
    },
    async profile(value){
      const kvkNumber=companyNumber(value),data=await request(`/v1/basisprofielen/${kvkNumber}`),embedded=data?._embedded||{},owner=embedded.eigenaar||{},main=embedded.hoofdvestiging||{};
      const addresses=main.adressen||owner.adressen||[],address=addresses.find(item=>item.type==='bezoekadres'&&String(item.indAfgeschermd||'Nee')!=='Ja')||addresses.find(item=>String(item.indAfgeschermd||'Nee')!=='Ja')||{};
      return{kvkNumber,name:data.naam||data.statutaireNaam||main.eersteHandelsnaam||'',rsin:owner.rsin||main.rsin||'',legalForm:owner.uitgebreideRechtsvorm||owner.rechtsvorm||'',address:formatKvkAddress(address),tradeNames:(data.handelsnamen||main.handelsnamen||[]).map(item=>typeof item==='string'?item:item.naam).filter(Boolean),sbiActivities:(data.sbiActiviteiten||main.sbiActiviteiten||[]).map(item=>({code:String(item.sbiCode||''),description:String(item.sbiOmschrijving||''),main:String(item.indHoofdactiviteit||'').toLowerCase()==='ja'})),websites:(main.websites||owner.websites||[]).map(String),nonMailing:String(data.indNonMailing||main.indNonMailing||'').toLowerCase()==='ja',registrationDate:data.formeleRegistratiedatum||''};
    }
  };
}

export { companyNumber as validateKvkNumber };
