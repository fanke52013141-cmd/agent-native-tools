// These are upper bounds. Simple operations still finish on the first receipt.
export function planTurn(message: string) {
  const analysis = /分析|趋势|对比|同比|环比|复盘|预测|为什么|总结|整体概况/.test(message);
  const domains = [
    /账单|收支|消费|支出|收入|花了|记账|午饭|早餐|晚饭|午餐|晚餐|餐饮|元|块钱|付款/.test(message) && 'bill',
    /任务卡|习惯|打卡|坚持/.test(message) && 'task',
    /待办|提醒|闹钟|日程|顺延/.test(message) && 'todo',
    /笔记|记事|灵感|备忘/.test(message) && 'note',
  ].filter(Boolean);
  const complex = domains.length > 1 || /半年|全年|综合|跨|季度|整体/.test(message);
  const broad = domains.length !== 1 || /刚才|上次|那笔|上一条|之前|这条|改成|改为|最近一次|另外|顺便/.test(message);
  return {
    rounds: analysis ? (complex ? 6 : 4) : complex || /批量|修改|改成|删除/.test(message) ? 3 : 2,
    needs: (domain: string) => broad || domains.includes(domain),
  };
}
