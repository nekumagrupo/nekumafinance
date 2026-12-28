// This file is inserted inside the Nekuma app closure by an opt-in preview build.
// No global state or auth token is exported. Only approved links are published.
(function initCasaBoardBridge(){
  const PANEL_ID = "casa-board-link-panel";
  let busy = false, refreshInFlight = false, lastRefresh = "";
  const ownSources = () => factorySources().filter(source =>
    !!remoteSession.user?.id && workItemOwnerId(source) === remoteSession.user.id);
  const ready = () => remoteStore.enabled && remoteSession.status === "ready" && !!remoteSession.user?.id
    && !!remoteSession.householdId && !!remoteSession.lastSyncedAt && !remoteSession.saving
    && !remotePullInFlight && !resetInProgress && !hasPendingLocalChanges();
  const rpc = async (name, args) => {
    const {data,error} = await remoteStore.client.rpc(name,args);
    if (error) throw new Error("Integracao indisponivel. Confirme a configuracao com o administrador.");
    return data;
  };
  function japanMonth(){
    return new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit"})
      .formatToParts(new Date()).filter(p=>p.type==="year"||p.type==="month").map(p=>p.value).join("-");
  }
  function snapshot(sourceId, includeCalendar){
    return createSnapshot({sourceId,month:japanMonth(),includeCalendar,
      factorySources:ownSources,factoryScheduleDay,dashboardSalaryCards});
  }
  function stamp(){
    return [remoteSession.user?.id,remoteSession.householdId,remoteSession.lastSyncedAt,japanMonth()].join("|");
  }
  async function refreshLinks(force=false){
    if (!ready() || refreshInFlight || (!force && stamp() === lastRefresh)) return;
    refreshInFlight=true;
    const before=stamp();
    try {
      const links=await rpc("casa_board_list",{p_household:remoteSession.householdId});
      if (!ready() || before!==stamp()) return;
      for (const link of links||[]) {
        if(!ready() || before!==stamp()) return;
        if (!ownSources().some(x=>x.id===link.source_id)) continue;
        const ok=await rpc("casa_board_publish",{p_link:link.id,p_snapshot:snapshot(link.source_id,link.include_calendar),p_source_updated_at:remoteSession.lastSyncedAt});
        if (!ok) return;
      }
      if (before===stamp()) lastRefresh=before;
    } catch { /* Integration must never block the ordinary finance app. */ }
    finally {refreshInFlight=false;}
  }
  function make(tag,text,cls){
    const element=document.createElement(tag);
    if(text) element.textContent=text;
    if(cls) element.className=cls;
    return element;
  }
  async function renderLinks(list,status){
    const before=stamp();
    try {
      const links=await rpc("casa_board_list",{p_household:remoteSession.householdId});
      if(before!==stamp()||!list.isConnected) return;
      list.replaceChildren();
      if(!links?.length) list.append(make("p","Nenhum dispositivo conectado.","row-meta"));
      for(const link of links||[]){
        const row=make("div",null,"field");
        const source=ownSources().find(x=>x.id===link.source_id);
        row.append(make("p", (source?.name||"Salario")+" · "+(link.include_calendar?"Escala e salario":"Somente salario")+" · expira "+new Date(link.expires_at).toLocaleDateString("pt-BR"),"row-meta"));
        const button=make("button","Desconectar","small-action");
        button.type="button";
        button.addEventListener("click",async()=>{
          if(!confirm("Desconectar este dispositivo da Nossa Casa?")) return;
          button.disabled=true;
          try { await rpc("casa_board_revoke",{p_link:link.id}); lastRefresh=""; await renderLinks(list,status); }
          catch {status.textContent="Nao foi possivel desconectar.";button.disabled=false;}
        });
        row.append(button);list.append(row);
      }
    } catch {if(status.isConnected) status.textContent="Integracao ainda nao configurada no servidor.";}
  }
  function mount(){
    if(!remoteStore.enabled || remoteSession.status!=="ready" || state.ui.activeTab!=="settings" || document.getElementById(PANEL_ID)) return;
    const parent=app.querySelector(".settings-smart-primary");
    if(!parent) return;
    const panel=make("section",null,"content-panel");panel.id=PANEL_ID;
    panel.append(make("h2","Nossa Casa AI Board"));
    panel.append(make("p","Compartilhe apenas o salario liquido previsto e, opcionalmente, a sua escala. Nenhuma senha, saldo ou transacao sera enviado.","row-meta"));
    const form=make("form",null,"form-grid");form.noValidate=true;
    const source=make("select");source.setAttribute("aria-label","Empresa do Nekuma");
    for (const item of ownSources()){const option=make("option",item.name||"Empresa");option.value=item.id;source.append(option);}
    const code=make("input");code.placeholder="Codigo de conexao da Nossa Casa";code.autocomplete="off";code.spellcheck=false;code.maxLength=64;code.setAttribute("aria-label","Codigo de conexao");
    const calendar=make("input");calendar.type="checkbox";
    const label=make("label"," Compartilhar tambem minha escala");label.prepend(calendar);
    const button=make("button","Autorizar dispositivo por 30 dias","primary-button");button.type="submit";button.disabled=!source.options.length;
    const status=make("p",null,"row-meta");status.setAttribute("role","status");
    form.append(source,code,label,button,status);panel.append(form);
    const list=make("div");panel.append(list);parent.append(panel);
    form.addEventListener("submit",async(event)=>{
      event.preventDefault();event.stopPropagation();
      if(busy)return;
      const hash=code.value.trim().toLowerCase();
      if(!/^[0-9a-f]{64}$/.test(hash)){status.textContent="Informe o codigo de 64 caracteres da Board.";return;}
      if(!ready()){status.textContent="Aguarde a sincronizacao do Nekuma e tente novamente.";return;}
      if(!confirm("Autorizar este dispositivo a ler somente o salario liquido previsto"+(calendar.checked?" e a sua escala":"")+" por 30 dias?"))return;
      busy=true;button.disabled=true;const before=stamp();
      try {
        const payload=snapshot(source.value,calendar.checked);
        await rpc("casa_board_link",{p_household:remoteSession.householdId,p_source:source.value,p_calendar:calendar.checked,p_token_hash:hash,p_snapshot:payload,p_source_updated_at:remoteSession.lastSyncedAt});
        if(before===stamp()&&status.isConnected){status.textContent="Dispositivo autorizado.";code.value="";await renderLinks(list,status);}
      } catch {if(status.isConnected)status.textContent="Conexao nao realizada. Verifique o codigo, a empresa e a sincronizacao.";}
      finally {busy=false;button.disabled=false;}
    });
    void renderLinks(list,status);
  }
  new MutationObserver(()=>{mount();void refreshLinks();}).observe(app,{childList:true});
  window.addEventListener("focus",()=>{mount();void refreshLinks();});
  setInterval(()=>{mount();void refreshLinks();}, 30000);
  mount();void refreshLinks();
})();
