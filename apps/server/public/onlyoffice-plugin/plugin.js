(() => {
  let variables=[];
  const byId=id=>document.getElementById(id),select=byId('variable'),details=byId('details'),status=byId('status');
  const selected=()=>variables.find(item=>item.variableKey===select.value);
  function render(){const variable=selected();details.hidden=!variable;byId('insert').disabled=!variable;if(!variable)return;byId('title').textContent=variable.title;byId('description').textContent=variable.description||'No description.';byId('help').textContent=variable.helpText||'';byId('placeholder').textContent=`{{${variable.variableKey}}}`;}
  byId('catalog').addEventListener('change',async event=>{try{const payload=JSON.parse(await event.target.files[0].text());if(payload.schema!=='domino.onlyoffice.variables.v1'||!Array.isArray(payload.variables))throw new Error('This is not a Themis variable catalog.');variables=payload.variables;select.innerHTML='<option value="">Choose a variable</option>'+variables.map(item=>`<option value="${String(item.variableKey).replaceAll('&','&amp;').replaceAll('"','&quot;')}">${String(item.title).replaceAll('&','&amp;').replaceAll('<','&lt;')}</option>`).join('');status.textContent=`Loaded ${variables.length} variables from ${payload.template?.name||'template'}.`;render();}catch(error){status.textContent=error.message;}});
  select.addEventListener('change',render);
  byId('insert').addEventListener('click',()=>{const variable=selected();if(!variable)return;const placeholder=`{{${variable.variableKey}}}`;if(!window.Asc?.plugin)return status.textContent='Open this panel inside ONLYOFFICE Desktop Editors.';window.Asc.plugin.executeMethod('PasteText',[placeholder],()=>{status.textContent=`Inserted ${placeholder}`;});});
  if(window.Asc?.plugin){window.Asc.plugin.init=render;window.Asc.plugin.button=id=>{if(id===-1)window.Asc.plugin.executeCommand('close','');};}
})();
