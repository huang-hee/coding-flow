const task = (role, suffix) => ({ name: `cf_${role.replaceAll('-', '_')}__${suffix}`, role })

export const scenarios = [
  {
    id: 'S1',
    title: '六岗位并发',
    description: '同一需求同时派发技术负责人、产品助理、UI、工程师、测试、评审六个独立子任务。技术负责人只作为本次明确派发的子任务，不改变主会话身份。',
    logic: '原生 default 类型按各自任务身份加载六份正式职责；全员启动屏障保证并发。',
    tasks: ['tech-leader', 'pd-assistant', 'ui', 'engineer', 'tester', 'reviewer'].map((role) => task(role, 's1')),
  },
  {
    id: 'S2',
    title: '相同岗位不同任务',
    description: '两个工程师同时处理登录页和订单页；岗位相同，任务身份、正式加载标识和观察凭据各自独立。',
    logic: '岗位不是唯一任务身份；回执与当前子会话对应。',
    tasks: [task('engineer', 'login'), task('engineer', 'order')],
  },
  {
    id: 'S3',
    title: '启动准备乱序',
    description: '工程师、测试、评审按顺序派发；三个观察器均进入屏障后分别延时 3000、1500、0 毫秒，检查准备完成乱序时职责仍属于原任务。',
    logic: '正式角色选择与观察器准备完成的顺序无关。',
    tasks: [task('engineer', 'slow'), task('tester', 'middle'), task('reviewer', 'fast')],
    delays: { cf_engineer__slow: 3000, cf_tester__middle: 1500, cf_reviewer__fast: 0 },
  },
  {
    id: 'S4',
    title: '普通子任务混入',
    description: '一个正式插件工程师任务与一个普通资料整理任务同时启动；普通任务只收到自己的测试观察凭据，不得获得任何插件职责或正式角色加载标识。',
    logic: '普通任务零职责；测试观察凭据不提供岗位信息。',
    tasks: [task('engineer', 'plugin'), { name: 'ordinary_notes', role: null }],
  },
  {
    id: 'S5',
    title: '两个父会话并行',
    description: '两个独立父会话在同一个项目、同一份已安装正式插件下，同时派发同名工程师和测试任务；正式标识与观察凭据保持会话隔离。',
    logic: '根会话、子会话、任务名联合核对；同名任务不能跨会话串用职责。',
    tasks: [task('engineer', 'shared'), task('tester', 'shared')],
    parents: 2,
  },
]
