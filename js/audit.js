(() => {
  'use strict';
  // 操作日志：各模块在关键操作成功后调用 log(action, detail)，失败路径不调用。
  function log(action,detail){
    const state=HSStore.state;
    const operator=state.staff.find(s=>s.id===state.currentUser)?.name || state.currentUser;
    const entry={date:'2026-12-09',operator,action:String(action),detail:String(detail??'').trim()};
    HSStore.save({...state,auditLog:state.auditLog.concat(entry)});
    return entry;
  }
  // filter: {action, operator}；按日期倒序（同日按登记先后倒序）。
  function list(filter={}){
    return HSStore.state.auditLog.filter(e=>(!filter.action || e.action===filter.action) && (!filter.operator || e.operator===filter.operator)).slice().reverse();
  }
  globalThis.HSAudit={log,list};
})();
