import { createHash } from 'node:crypto';
import { defaultMergeDraft, taskMarkdown } from '../shared/core';
import {
  emptyWorkspace,
  PRESET_PROJECT_IDS,
  type Conversation,
  type ExportRecord,
  type ExportTaskSnapshot,
  type FeatureModule,
  type Project,
  type Proposal,
  type Requirement,
  type Task,
  type Workspace,
} from '../shared/model';
import type {
  DevelopmentReceiptRecord,
  ExecutionRecord,
  ProjectProtocolRecord,
} from '../shared/projectProtocol';
import {
  taskContentFingerprint,
  taskDeliveryIdentity,
} from '../shared/taskIdentity';

export { PRESET_PROJECT_IDS } from '../shared/model';

export const PRESET_DATA_VERSION = 1;

// 兼容既有内部调用；旧 ID 只用于识别上一版系统预置数据。
export const DEMO_PORTFOLIO_ID = PRESET_PROJECT_IDS[0];
export const DEMO_ORDERS_ID = PRESET_PROJECT_IDS[1];
export const DEMO_READING_ID = PRESET_PROJECT_IDS[2];
export const LEGACY_DEMO_PROJECT_IDS = [
  'demo_portfolio',
  'demo_reading_notes',
] as const;
export const DEMO_TASK_IDS = Array.from(
  { length: 12 },
  (_, index) => `${DEMO_PORTFOLIO_ID}_T${String(index + 1).padStart(2, '0')}`,
);
export const DEMO_CONVERSATION_IDS = {
  preparation: `${DEMO_PORTFOLIO_ID}_C01`,
  cases: `${DEMO_PORTFOLIO_ID}_C02`,
  preferences: `${DEMO_PORTFOLIO_ID}_C03`,
  visual: `${DEMO_PORTFOLIO_ID}_C04`,
} as const;
export const DEMO_BATCH_IDS = [
  `${DEMO_PORTFOLIO_ID}_B01`,
  `${DEMO_PORTFOLIO_ID}_B02`,
  `${DEMO_ORDERS_ID}_B01`,
  `${DEMO_READING_ID}_B01`,
] as const;
export const DEMO_MERGE_PROPOSAL_ID = `${DEMO_PORTFOLIO_ID}_P01`;

const LEGACY_TASK_IDS = new Set([
  ...Array.from(
    { length: 12 },
    (_, index) => `demo_portfolio_T${String(index + 1).padStart(2, '0')}`,
  ),
  'demo_portfolio_legacy_home',
]);
const LEGACY_CONVERSATION_IDS = new Set([
  'demo_portfolio_C01',
  'demo_portfolio_C02',
  'demo_portfolio_C03',
  'demo_portfolio_C04',
  'demo_reading_C01',
  'demo_reading_C02',
]);
const LEGACY_OCCURRENCE_IDS = new Set([
  ...Array.from(
    { length: 12 },
    (_, index) => `demo_occ_T${String(index + 1).padStart(2, '0')}`,
  ),
  'demo_occ_legacy_home',
  'demo_occ_T12',
]);
const LEGACY_REQUIREMENT_IDS = new Set([
  'demo_req_intro',
  'demo_req_cases',
  'demo_req_articles',
  'demo_req_mobile',
  'demo_reading_req_notes',
  'demo_reading_req_tags',
]);
const LEGACY_MODULE_IDS = new Set([
  'demo_module_cases',
  'demo_module_articles',
]);
const LEGACY_PROPOSAL_IDS = new Set([
  'demo_proposal_merge',
  'demo_proposal_reuse',
  'demo_proposal_impact',
]);
const LEGACY_RECORD_IDS = new Set(['demo_receipt_T01', 'demo_receipt_T06']);
const LEGACY_RUN_IDS = new Set([
  'demo_analysis_portfolio',
  'demo_sync_portfolio',
  'demo_sync_reading',
]);

const at = (day: string, minute: number): string => {
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  return `2026-11-${day}T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00+08:00`;
};
const digest = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

interface TaskDefinition {
  title: string;
  conversation: number;
  module?: number;
  requirements: number[];
  dependencies?: number[];
  goal: string;
  scope: string;
  reuse: string;
  limit: string;
  acceptance: [string, string];
  receipt?: {
    outcome: '完成' | '部分完成';
    summary: string;
    content: string;
  };
}

interface ProjectDefinition {
  id: (typeof PRESET_PROJECT_IDS)[number];
  name: string;
  day: string;
  conversations: Array<{
    title: string;
    messages: Array<[role: 'user' | 'agent', content: string]>;
  }>;
  requirements: Array<{
    title: string;
    description: string;
    scope: string;
    acceptance: [string, string];
    module: number;
  }>;
  modules: Array<{ name: string; description: string }>;
  tasks: TaskDefinition[];
  exportGroups: Array<{ label: string; indexes: number[] }>;
  proposals: Array<{
    type: Proposal['type'];
    title: string;
    reason: string;
    evidence: string[];
    impact: string;
    diff: string;
    sources: number[];
    merge?: {
      title: string;
      goal: string;
      scope: string;
      reuse: string;
      limit: string;
    };
  }>;
}

const taskBody = (
  definition: Pick<TaskDefinition, 'goal' | 'scope' | 'reuse' | 'limit'>,
): string =>
  [
    `## 目标\n${definition.goal}`,
    `## 范围\n${definition.scope}`,
    `## 复用方向\n${definition.reuse}`,
    `## 必要限制\n${definition.limit}`,
  ].join('\n\n');

const definitions: ProjectDefinition[] = [
  {
    id: PRESET_PROJECT_IDS[0],
    name: '商品独立站',
    day: '20',
    conversations: [
      {
        title: '商品浏览',
        messages: [
          ['user', '首页先把商品列表、分类和搜索做清楚，图片不着急堆太多。'],
          ['agent', '先统一商品卡片和筛选状态，搜索结果要能回到具体商品。'],
          ['user', '详情里让我选规格再加购物车，缺货的规格不要让人误点。'],
        ],
      },
      {
        title: '购物结算',
        messages: [
          [
            'user',
            '购物车数量改完要马上重算金额，结算后给我一个清楚的订单结果。',
          ],
          ['agent', '数量边界和结算失败都需要明确提示，不能只跳页面。'],
          ['user', '优惠码先做输入校验， invalid 的时候保留原来的订单内容。'],
        ],
      },
      {
        title: '内容与偏好',
        messages: [
          ['user', '商品图能点开看大图；另外晚上用的时候想要深色模式。'],
          [
            'agent',
            '图片预览沿用现有弹层能力，主题切换先确认可复用的基础样式。',
          ],
        ],
      },
      {
        title: '选品讨论',
        messages: [
          [
            'user',
            '第一批上架的样品我们还没定，先聊聊哪些品类适合作为首轮内容。',
          ],
          ['agent', '可以先按使用场景分组，这一轮只讨论选品，不新增开发任务。'],
          ['user', '好，等样品确认后再补商品资料。'],
        ],
      },
    ],
    requirements: [
      {
        title: '快速找到想买的商品',
        description:
          '访客能从列表进入商品详情，并通过分类、搜索和规格缩小选择范围。',
        scope: '商品列表、分类、搜索、详情和规格选择。',
        acceptance: ['筛选后列表与数量提示一致', '详情可选择有效规格'],
        module: 0,
      },
      {
        title: '顺畅完成一次购买',
        description:
          '把商品加入购物车后，可以调整数量、填写结算信息并查看订单结果。',
        scope: '购物车、数量调整、结算、订单结果和优惠码。',
        acceptance: ['金额随数量正确变化', '结算成功或失败均有明确结果'],
        module: 1,
      },
      {
        title: '舒适查看商品内容',
        description: '商品图片支持放大查看，站点也提供可记忆的深色主题。',
        scope: '图片预览和主题偏好，不包含图片上传后台。',
        acceptance: ['图片可放大并关闭', '主题选择在下次打开后保留'],
        module: 2,
      },
    ],
    modules: [
      {
        name: '商品浏览',
        description: '商品列表、分类、搜索、详情与规格选择。',
      },
      { name: '交易流程', description: '购物车、结算、优惠码与订单结果。' },
      { name: '展示偏好', description: '商品图片预览与深色主题。' },
    ],
    tasks: [
      {
        title: '商品列表',
        conversation: 0,
        module: 0,
        requirements: [0],
        goal: '让访客快速看到首批商品和关键价格信息。',
        scope: '商品卡片、名称、价格、库存提示与空列表状态。',
        reuse: '复用现有列表容器、卡片样式和空态组件。',
        limit: '只使用本地虚构商品资料，不接商品后台或推荐服务。',
        acceptance: ['卡片信息完整且布局整齐', '空列表显示清楚提示'],
        receipt: {
          outcome: '完成',
          summary: '商品卡片和空列表状态已完成。',
          content:
            '已实现商品列表与空态，并检查窄窗口显示；该反馈不代表验收通过。',
        },
      },
      {
        title: '商品分类',
        conversation: 0,
        module: 0,
        requirements: [0],
        dependencies: [0],
        goal: '让访客按品类缩小商品范围。',
        scope: '分类入口、选中状态、筛选结果与无匹配空态。',
        reuse: '复用列表筛选状态和现有按钮组，不另起一套交互。',
        limit: '分类数据先固定为虚构样例，不做多级类目编辑。',
        acceptance: ['分类切换后结果正确', '无匹配时显示空态'],
      },
      {
        title: '商品搜索',
        conversation: 0,
        module: 0,
        requirements: [0],
        dependencies: [0],
        goal: '支持按名称和简短描述查找商品。',
        scope: '关键词输入、防重复提交、结果列表和清空搜索。',
        reuse: '复用商品列表与分类筛选结果的数据结构。',
        limit: '只做本地大小写不敏感匹配，不引入搜索服务或分词依赖。',
        acceptance: ['关键词结果符合资料', '清空后恢复完整列表'],
      },
      {
        title: '商品详情',
        conversation: 0,
        module: 0,
        requirements: [0],
        dependencies: [0],
        goal: '集中展示商品卖点、价格和可选规格。',
        scope: '详情介绍、价格库存、规格区和返回列表入口。',
        reuse: '复用现有详情页容器、商品卡片数据与返回导航。',
        limit: '详情内容来自同一份本地资料，不重复维护第二份商品数据。',
        acceptance: ['详情信息与列表一致', '可从详情返回原列表'],
      },
      {
        title: '规格选择',
        conversation: 0,
        module: 0,
        requirements: [0],
        dependencies: [3],
        goal: '让访客选择有库存的颜色或尺寸后再购买。',
        scope: '规格选项、选中反馈、缺货禁用和价格差异提示。',
        reuse: '复用现有单选交互与库存字段，不新增规格后台。',
        limit: '没有有效规格时禁用加入购物车，并说明原因。',
        acceptance: ['有效规格可切换且反馈明确', '缺货规格不可提交'],
      },
      {
        title: '加入购物车',
        conversation: 1,
        module: 1,
        requirements: [1],
        dependencies: [4],
        goal: '把当前商品和已选规格准确放入购物车。',
        scope: '加入按钮、成功反馈、重复加入与购物车数量更新。',
        reuse: '复用现有购物车状态、提示组件和商品资料。',
        limit: '未选择有效规格时不得加入，不绕过库存校验。',
        acceptance: ['购物车保留正确商品和规格', '重复加入时数量按规则更新'],
      },
      {
        title: '购物车数量调整',
        conversation: 1,
        module: 1,
        requirements: [1],
        dependencies: [5],
        goal: '调整商品数量并实时更新金额，同时处理数量边界。',
        scope: '加减、手工输入、最小最大值、删除边界与小计重算。',
        reuse: '复用现有金额格式化、购物车状态和输入校验。',
        limit:
          '数量必须为正整数且不超过库存；越界时保留清楚提示，不静默改成其他数字。',
        acceptance: ['有效数量变更后小计正确', '越界或非整数输入有明确提示'],
        receipt: {
          outcome: '部分完成',
          summary: '数量加减和小计重算已完成，边界处理仍未完成。',
          content:
            '已完成正常数量调整；手工输入越界、库存上限和删除边界尚未完成，需继续处理。该反馈不代表验收通过。',
        },
      },
      {
        title: '结算信息',
        conversation: 1,
        module: 1,
        requirements: [1],
        dependencies: [6],
        goal: '收集完成虚构订单所需的最少联系与配送信息。',
        scope: '收货人、联系电话、地址、必填校验与错误定位。',
        reuse: '复用现有表单、校验提示和订单摘要组件。',
        limit: '不接真实支付、地址库或账号系统，不收集无关个人信息。',
        acceptance: ['必填项缺失时定位清楚', '有效信息可进入提交状态'],
      },
      {
        title: '订单结果',
        conversation: 1,
        module: 1,
        requirements: [1],
        dependencies: [7],
        goal: '提交后明确展示成功结果或失败原因。',
        scope: '成功订单摘要、失败重试、返回购物车和重复提交保护。',
        reuse: '复用现有结果页、提示组件和购物车数据。',
        limit: '使用本地模拟订单流程，不宣称真实支付或已发货。',
        acceptance: ['成功页展示订单摘要', '失败时保留信息并允许重试'],
      },
      {
        title: '优惠码',
        conversation: 1,
        module: 1,
        requirements: [1],
        dependencies: [7],
        goal: '让访客输入优惠码并看到准确的金额变化。',
        scope: '输入校验、有效与无效反馈、优惠移除和金额重算。',
        reuse: '复用订单摘要、金额格式化和现有提示组件。',
        limit: '只支持预置虚构优惠码，不接营销平台或用户画像。',
        acceptance: ['有效优惠码只应用一次', '无效提示不清空结算信息'],
      },
      {
        title: '图片放大',
        conversation: 2,
        module: 2,
        requirements: [2],
        dependencies: [3],
        goal: '让访客在不离开商品页的情况下查看商品细节。',
        scope: '点击预览、多图切换、关闭、键盘退出和窄窗口适配。',
        reuse: '优先复用成熟图片预览组件与现有图片列表。',
        limit: '关闭后恢复原页面位置，不引入新的图片编辑能力。',
        acceptance: ['图片可放大、切换和关闭', '键盘与窄窗口均可操作'],
      },
      {
        title: '深色模式',
        conversation: 2,
        requirements: [2],
        goal: '提供适合夜间浏览的深色主题并记住选择。',
        scope: '主题切换入口、颜色变量和本地偏好保存。',
        reuse: '复用当前主题能力与设计变量，暂不归档到既有功能模块。',
        limit: '不改变业务数据，不要求先补模块才能导出；保持文字对比度。',
        acceptance: ['浅色与深色主题可切换', '重新打开后保留主题选择'],
      },
    ],
    exportGroups: [
      { label: '商品浏览', indexes: [0, 1, 2] },
      { label: '购物流程', indexes: [5, 6] },
    ],
    proposals: [
      {
        type: '合并',
        title: '合并商品分类与搜索的筛选状态',
        reason: '分类和搜索都会改变商品列表，筛选状态可能重复维护。',
        evidence: [
          '商品分类：品类选中与结果空态',
          '商品搜索：关键词、清空与结果列表',
        ],
        impact: '审批通过后才合并为一项筛选任务，现有任务和导出快照先保留。',
        diff: '统一分类与关键词条件、结果数量和空态，保留两项原有验收要求。',
        sources: [1, 2],
        merge: {
          title: '商品分类与组合搜索',
          goal: '用一致的筛选状态查找商品。',
          scope: '分类、关键词、条件组合、结果数量和空态。',
          reuse: '复用商品列表与现有筛选交互。',
          limit: '仅本地样例匹配，不引入搜索服务。',
        },
      },
      {
        type: '复用',
        title: '结算与订单结果复用订单摘要',
        reason: '结算确认和订单成功页需要展示同一份订单摘要。',
        evidence: [
          '结算信息：提交前确认商品和金额',
          '订单结果：成功后展示订单摘要',
        ],
        impact: '只记录复用决定，不自动合并任务或改写正文。',
        diff: '确认共用订单摘要组件和数据映射，两项任务保持独立。',
        sources: [7, 8],
      },
      {
        type: '依赖',
        title: '规格选择影响加入购物车',
        reason: '购物车依赖有效规格和库存判断，规格变更会影响加入校验。',
        evidence: [
          '规格选择：缺货禁用与库存校验',
          '加入购物车：按已选规格加入',
        ],
        impact: '批准前不修改依赖；处理后提醒先完成规格校验再联调购物车。',
        diff: '保留当前依赖关系，并明确规格无效时不得加入。',
        sources: [4, 5],
      },
    ],
  },
  {
    id: PRESET_PROJECT_IDS[1],
    name: '小店订单管理后台',
    day: '21',
    conversations: [
      {
        title: '订单处理',
        messages: [
          ['user', '我每天先看订单列表，能按状态和时间筛一筛，再点开看详情。'],
          ['agent', '列表和筛选共用一套分页状态，详情里把处理记录放清楚。'],
          ['user', '几单可以批量加备注，但不要替我改订单状态。'],
        ],
      },
      {
        title: '客户管理',
        messages: [
          ['user', '把常客的姓名、联系方式和最近订单放一起，查起来方便。'],
          ['agent', '客户详情复用订单列表的数据，不另外维护一套订单副本。'],
        ],
      },
      {
        title: '经营复盘',
        messages: [
          ['user', '首页给个经营概览就行，数据我想按日期导出成表格。'],
          ['agent', '先统一日期范围和金额口径，导出要包含当前筛选条件。'],
        ],
      },
      {
        title: '开店交流',
        messages: [
          ['user', '最近在整理包装流程，先聊聊哪些订单需要单独备注。'],
          ['agent', '这轮只梳理业务习惯，不新增开发任务。'],
        ],
      },
    ],
    requirements: [
      {
        title: '集中查看和处理订单',
        description: '按状态和时间找到订单，查看详情并留下处理记录或批量备注。',
        scope: '订单列表、筛选、详情、状态记录和批量备注。',
        acceptance: ['筛选与分页结果一致', '详情保留操作记录'],
        module: 0,
      },
      {
        title: '快速了解客户',
        description: '从客户列表进入详情，查看联系信息和近期订单。',
        scope: '客户列表与客户详情，不包含会员营销。',
        acceptance: ['客户信息完整', '近期订单可追溯'],
        module: 1,
      },
      {
        title: '回顾经营情况',
        description: '查看关键经营数字，并按当前日期范围导出数据。',
        scope: '经营概览与数据导出，不接财务系统。',
        acceptance: ['概览口径与列表一致', '导出文件包含筛选范围'],
        module: 2,
      },
    ],
    modules: [
      {
        name: '订单处理',
        description: '订单列表、筛选、详情、状态记录与批量备注。',
      },
      { name: '客户资料', description: '客户列表与客户详情。' },
      { name: '经营数据', description: '经营概览与数据导出。' },
    ],
    tasks: [
      {
        title: '订单列表',
        conversation: 0,
        module: 0,
        requirements: [0],
        goal: '让店主快速浏览订单编号、金额、客户和当前状态。',
        scope: '列表字段、分页、空状态与进入详情入口。',
        reuse: '复用现有表格、分页和订单状态样式。',
        limit: '只使用虚构订单，不连接真实店铺或支付账户。',
        acceptance: ['列表字段与订单资料一致', '分页和空状态可用'],
        receipt: {
          outcome: '完成',
          summary: '订单列表、分页和详情入口已完成。',
          content:
            '已完成订单列表与空态，并检查分页切换；该反馈不代表验收通过。',
        },
      },
      {
        title: '订单筛选',
        conversation: 0,
        module: 0,
        requirements: [0],
        dependencies: [0],
        goal: '按状态和日期范围缩小订单列表。',
        scope: '状态、日期、应用筛选、重置与结果数量。',
        reuse: '复用列表查询状态和现有日期、选择控件。',
        limit: '日期边界按本地自然日处理，不自动修改订单数据。',
        acceptance: ['组合筛选结果正确', '重置后恢复完整列表'],
      },
      {
        title: '订单详情',
        conversation: 0,
        module: 0,
        requirements: [0],
        dependencies: [0],
        goal: '集中查看一单的商品、金额、收货信息和处理记录。',
        scope: '详情分区、状态展示、返回列表与记录时间线。',
        reuse: '复用订单列表数据、详情容器和时间线样式。',
        limit: '只读展示已有记录，不在详情中直接改订单状态。',
        acceptance: ['详情字段完整', '处理记录按时间展示'],
      },
      {
        title: '状态记录',
        conversation: 0,
        module: 0,
        requirements: [0],
        dependencies: [2],
        goal: '为订单状态变化留下可追溯的文字记录。',
        scope: '状态选项、备注、操作时间和重复提交保护。',
        reuse: '复用现有表单、确认提示和订单详情记录区。',
        limit: '仅记录店主主动提交的变化，不推断物流或支付结果。',
        acceptance: ['状态与备注一起保存', '重复提交不生成重复记录'],
      },
      {
        title: '批量备注',
        conversation: 0,
        module: 0,
        requirements: [0],
        dependencies: [0],
        goal: '给选中的多笔订单添加同一条处理备注。',
        scope: '选择、全选、备注输入、部分失败和结果反馈。',
        reuse: '复用现有选择状态、输入校验和提示组件。',
        limit: '不批量修改订单状态；失败项保留选择供重试。',
        acceptance: ['备注只写入选中订单', '部分失败时逐项说明'],
      },
      {
        title: '客户列表',
        conversation: 1,
        module: 1,
        requirements: [1],
        goal: '按姓名或联系电话查找客户。',
        scope: '客户卡片、最近订单摘要、搜索和空状态。',
        reuse: '复用订单列表中的客户字段与现有搜索交互。',
        limit: '不新增客户标签体系或营销分组。',
        acceptance: ['搜索结果与客户资料一致', '无结果时显示空态'],
      },
      {
        title: '客户详情',
        conversation: 1,
        module: 1,
        requirements: [1],
        dependencies: [5],
        goal: '查看客户基本信息和近期订单脉络。',
        scope: '联系方式、备注、近期订单与返回入口。',
        reuse: '复用客户列表数据和订单列表组件。',
        limit: '客户编辑先限于本地资料，不触碰真实个人数据。',
        acceptance: ['客户信息与列表一致', '近期订单可进入详情'],
      },
      {
        title: '经营概览',
        conversation: 2,
        module: 2,
        requirements: [2],
        dependencies: [1],
        goal: '按日期范围汇总订单数、销售额和待处理数量。',
        scope: '日期范围、关键指标、空数据与口径说明。',
        reuse: '复用订单筛选条件和金额格式化能力。',
        limit: '只统计当前项目的虚构订单，不接入真实财务报表。',
        acceptance: ['指标与筛选后的订单一致', '空范围有明确提示'],
      },
      {
        title: '数据导出',
        conversation: 2,
        requirements: [2],
        dependencies: [7],
        goal: '把当前筛选范围内的订单保存为可核对的表格文件。',
        scope: '字段、日期范围、文件名、写入结果与失败反馈。',
        reuse: '复用现有导出流程、文件保存与表格字段映射。',
        limit: '只导出当前范围；失败时不得标记为成功。',
        acceptance: ['文件内容与当前范围一致', '写入失败有明确提示'],
      },
    ],
    exportGroups: [{ label: '订单查看', indexes: [0, 1, 2] }],
    proposals: [
      {
        type: '合并',
        title: '合并订单列表与筛选状态',
        reason: '筛选条件和分页都直接影响订单列表，存在重复状态维护。',
        evidence: [
          '订单列表：分页与结果列表',
          '订单筛选：状态、日期与结果数量',
        ],
        impact: '审批前不改任务；通过后统一列表查询状态。',
        diff: '合并筛选、分页、重置与结果数量，保留原有验收。',
        sources: [0, 1],
        merge: {
          title: '订单列表与组合筛选',
          goal: '用一套查询状态查看订单。',
          scope: '订单列表、状态日期筛选、分页、重置与空态。',
          reuse: '复用现有表格、分页和日期控件。',
          limit: '仅查询，不修改订单。',
        },
      },
      {
        type: '依赖',
        title: '状态记录影响经营概览口径',
        reason: '待处理数量依赖订单状态记录的准确时间。',
        evidence: ['状态记录：记录状态变化时间', '经营概览：统计待处理数量'],
        impact: '仅提示关联，不自动改任务或指标公式。',
        diff: '确认概览使用状态记录时间，并保留口径说明。',
        sources: [3, 7],
      },
    ],
  },
  {
    id: PRESET_PROJECT_IDS[2],
    name: '习惯打卡 App',
    day: '22',
    conversations: [
      {
        title: '打卡日常',
        messages: [
          ['user', '打开先看到今天要做的，点一下就完成，点错了能撤销。'],
          ['agent', '完成和撤销都只改当天记录，连续天数从有效打卡重新计算。'],
          ['user', '周末不想打卡，周期的规则要能说清楚。'],
        ],
      },
      {
        title: '计划与提醒',
        messages: [
          ['user', '新建习惯时让我填名称和周期，提醒先支持每天固定时间。'],
          ['agent', '先覆盖每天、工作日和自定义星期，复杂规则留到后续。'],
          ['user', '提醒时间改了要保存，不要让我重新建习惯。'],
        ],
      },
      {
        title: '回顾',
        messages: [
          ['user', '按月看日历，哪些天完成一眼就能看出来，连续天数也算给我。'],
          ['agent', '日历和连续天数共用同一份完成记录。'],
        ],
      },
      {
        title: '使用交流',
        messages: [
          ['user', '我在想第一次用是先建一个习惯，还是先记一笔使用感受。'],
          ['agent', '这轮只讨论使用习惯，不新增开发任务。'],
        ],
      },
    ],
    requirements: [
      {
        title: '轻松完成每日打卡',
        description: '查看今日习惯、完成打卡，并在误操作时撤销当天记录。',
        scope: '今日列表、打卡、撤销和连续天数。',
        acceptance: ['当天完成状态准确', '撤销后连续天数正确'],
        module: 0,
      },
      {
        title: '安排适合自己的习惯',
        description: '创建习惯并设置周期与提醒时间。',
        scope: '创建习惯、周期和提醒，不包含账号同步。',
        acceptance: ['周期规则可保存', '提醒时间修改后生效'],
        module: 1,
      },
      {
        title: '回顾长期坚持情况',
        description: '通过按月日历查看完成分布和连续打卡情况。',
        scope: '日历展示与连续天数，不引入社交排行。',
        acceptance: ['日历与每日记录一致', '连续天数按周期计算'],
        module: 2,
      },
    ],
    modules: [
      { name: '每日打卡', description: '今日列表、打卡、撤销与连续天数。' },
      { name: '习惯计划', description: '创建习惯、周期与提醒。' },
      { name: '打卡回顾', description: '按月日历与连续天数。' },
    ],
    tasks: [
      {
        title: '今日列表',
        conversation: 0,
        module: 0,
        requirements: [0],
        goal: '打开应用即可看到今天需要完成的习惯。',
        scope: '今日日期、习惯名称、完成状态和空列表。',
        reuse: '复用现有列表、日期格式化与空态组件。',
        limit: '只显示当天周期内到期的习惯，不把未来计划混入。',
        acceptance: ['列表只包含今日到期习惯', '完成状态与当天记录一致'],
      },
      {
        title: '打卡',
        conversation: 0,
        module: 0,
        requirements: [0],
        dependencies: [0],
        goal: '一键记录今天已完成某项习惯。',
        scope: '完成动作、即时反馈、重复点击与本地日期边界。',
        reuse: '复用现有按钮、本地日期和习惯记录状态。',
        limit: '重复点击保持同一天一条有效记录，不补写过去日期。',
        acceptance: ['完成后列表即时更新', '重复点击不产生重复记录'],
        receipt: {
          outcome: '完成',
          summary: '当日打卡与重复点击保护已完成。',
          content:
            '已完成当天打卡和幂等保护，并检查日期边界；该反馈不代表验收通过。',
        },
      },
      {
        title: '撤销',
        conversation: 0,
        module: 0,
        requirements: [0],
        dependencies: [1],
        goal: '让误打卡可以撤销并正确重算连续天数。',
        scope: '撤销确认、当天记录删除与连续天数更新。',
        reuse: '复用现有确认提示、记录状态和日期计算。',
        limit: '只允许撤销当天记录，不静默删除历史。',
        acceptance: ['撤销后当天状态恢复', '连续天数按剩余记录重算'],
      },
      {
        title: '创建习惯',
        conversation: 1,
        module: 1,
        requirements: [1],
        goal: '用最少字段建立一项可执行的 habit。',
        scope: '名称、说明、默认周期、保存校验与空状态。',
        reuse: '复用现有表单、校验提示和本地存储结构。',
        limit: '名称为必填，暂不要求图标、颜色或账号信息。',
        acceptance: ['有效信息可创建习惯', '空名称和重复提交有提示'],
      },
      {
        title: '周期',
        conversation: 1,
        module: 1,
        requirements: [1],
        dependencies: [3],
        goal: '按每天、工作日或选定星期安排习惯。',
        scope: '周期类型、星期选择、保存与到期判断。',
        reuse: '复用现有日期计算和表单控件，统一今日列表的到期规则。',
        limit: '暂不支持闰日、复杂补卡或跨时区规则。',
        acceptance: ['各类周期到期判断正确', '修改周期后今日列表同步'],
      },
      {
        title: '日历',
        conversation: 2,
        module: 2,
        requirements: [2],
        dependencies: [1],
        goal: '按月查看每天是否完成 habit。',
        scope: '月份切换、完成标记、空数据和窄窗口布局。',
        reuse: '复用现有日历组件、日期计算和打卡记录。',
        limit: '日历只读展示，不在这里补写历史记录。',
        acceptance: ['标记与每日记录一致', '月份切换和窄窗口可用'],
      },
      {
        title: '连续天数',
        conversation: 0,
        module: 0,
        requirements: [0, 2],
        dependencies: [1, 4],
        goal: '按 habit 周期计算当前连续完成天数。',
        scope: '连续计数、跨月计算、撤销重算和无记录状态。',
        reuse: '复用周期与打卡记录，避免维护第二份完成数据。',
        limit: '只按计划周期计算，不把未到期日算作中断。',
        acceptance: ['周期内连续计数正确', '跨月和撤销后结果一致'],
      },
      {
        title: '提醒',
        conversation: 1,
        requirements: [1],
        dependencies: [3, 4],
        goal: '在设定时间提示完成 habit。',
        scope: '提醒开关、时间选择、保存反馈和周期变化后的下次提醒。',
        reuse: '复用现有时间选择、偏好存储和周期计算。',
        limit: '先提供本地提醒配置，不宣称系统通知已实际送达。',
        acceptance: ['提醒时间可保存和修改', '周期变化后下次时间正确'],
      },
    ],
    exportGroups: [{ label: '每日打卡', indexes: [0, 1, 2] }],
    proposals: [
      {
        type: '复用',
        title: '日历与连续天数共用日期计算',
        reason: '两项功能都依赖同一份日期范围和打卡记录。',
        evidence: ['日历：按月展示完成标记', '连续天数：跨月与周期计算'],
        impact: '只记录复用决定，不自动合并任务。',
        diff: '确认共用日期工具和记录查询，保留各自界面验收。',
        sources: [5, 6],
      },
    ],
  },
];

function exportSnapshot(task: Task): ExportTaskSnapshot {
  const version = task.versions[0];
  return {
    taskId: task.id,
    projectId: task.projectId,
    version: version.version,
    versionId: version.id,
    versionCreatedAt: version.createdAt,
    title: version.title,
    body: version.body,
    acceptance: [...version.acceptance],
    contentFingerprint:
      version.contentFingerprint || taskContentFingerprint(version),
    status: task.status,
    difficulty: structuredClone(task.difficulty),
    verification: structuredClone(task.verification),
    dependencies: [...task.dependencies],
    requirementIds: [...task.requirementIds],
    featureModuleIds: [...task.featureModuleIds],
    sourceOccurrenceIds: [...task.sourceOccurrenceIds],
    sourceLabel: task.sourceLabel,
  };
}

function addProject(workspace: Workspace, definition: ProjectDefinition): void {
  const { id: projectId, day } = definition;
  const startedAt = at(day, 530);
  const conversations: Conversation[] = definition.conversations.map(
    (conversation, index) => {
      const conversationId = `${projectId}_C${String(index + 1).padStart(2, '0')}`;
      const createdAt = at(day, 540 + index * 10);
      const messages = conversation.messages.map(
        ([role, content], messageIndex) => ({
          id: `${conversationId}_M${String(messageIndex + 1).padStart(2, '0')}`,
          role,
          content,
          createdAt: at(day, 540 + index * 10 + messageIndex + 1),
        }),
      );
      return {
        id: conversationId,
        projectId,
        sourceTool: index % 2 === 0 ? 'Codex' : 'Qoder',
        sourceConversationId: `${projectId}_source_C${String(index + 1).padStart(2, '0')}`,
        title: conversation.title,
        titleOrigin: 'source',
        syncedAt: at(day, 610 + index),
        sourceType: 'demo',
        syncStatus: '已同步',
        sourceCreatedAt: createdAt,
        sourceMessages: messages,
      };
    },
  );
  workspace.conversations.push(...conversations);

  const project: Project = {
    id: projectId,
    name: definition.name,
    path: '',
    accessStatus: '已登记',
    source: 'demo',
    createdAt: startedAt,
    recordingStart: {
      startedAt,
      sources: [
        {
          sourceTool: 'Codex',
          capturedAt: startedAt,
          conversations: conversations.map((conversation) => ({
            sourceConversationId: conversation.id,
            sourceCreatedAt: conversation.sourceCreatedAt,
            messageIds:
              conversation.sourceMessages?.map((message) => message.id) || [],
            lastMessageId: conversation.sourceMessages?.at(-1)?.id,
            lastMessageAt: conversation.sourceMessages?.at(-1)?.createdAt,
            fingerprint: digest(
              conversation.sourceMessages?.map((message) => message.id),
            ),
          })),
        },
      ],
    },
    deployment: {
      projectRegistration: '完成',
      rules: '未接入',
      tools: '未接入',
      firstSync: '未同步',
    },
  };
  workspace.projects.push(project);

  const modules: FeatureModule[] = definition.modules.map((module, index) => ({
    id: `${projectId}_M${String(index + 1).padStart(2, '0')}`,
    projectId,
    name: module.name,
    description: module.description,
    requirementIds: definition.requirements
      .map((requirement, requirementIndex) =>
        requirement.module === index
          ? `${projectId}_R${String(requirementIndex + 1).padStart(2, '0')}`
          : undefined,
      )
      .filter((value): value is string => Boolean(value)),
    createdAt: at(day, 535),
    updatedAt: at(day, 610),
  }));
  workspace.featureModules.push(...modules);

  const tasks: Task[] = definition.tasks.map((task, index) => {
    const taskId = `${projectId}_T${String(index + 1).padStart(2, '0')}`;
    const body = taskBody(task);
    const createdAt = at(day, 550 + index * 4);
    const occurrenceId = `${projectId}_O${String(index + 1).padStart(2, '0')}`;
    workspace.sourceOccurrences.push({
      id: occurrenceId,
      conversationId: `${projectId}_C${String(task.conversation + 1).padStart(2, '0')}`,
      sourceTool: conversations[task.conversation].sourceTool,
      sourceRecordId: `${taskId}_source`,
      importedAt: createdAt,
      sourceFingerprint: digest(body),
      sourceContentFingerprint: digest(body),
      sourceSnapshot: body,
    });
    return {
      id: taskId,
      projectId,
      conversationId: `${projectId}_C${String(task.conversation + 1).padStart(2, '0')}`,
      title: task.title,
      body,
      acceptance: [...task.acceptance],
      dependencies: (task.dependencies || []).map(
        (dependency) =>
          `${projectId}_T${String(dependency + 1).padStart(2, '0')}`,
      ),
      requirementIds: task.requirements.map(
        (requirement) =>
          `${projectId}_R${String(requirement + 1).padStart(2, '0')}`,
      ),
      featureModuleIds:
        task.module === undefined ? [] : [modules[task.module].id],
      status:
        task.receipt?.outcome === '部分完成'
          ? '执行中'
          : task.receipt
            ? '待验收'
            : '待执行',
      difficulty: {
        level:
          task.requirements.length > 1 || (task.dependencies || []).length > 1
            ? '中等'
            : '简单',
        source: '人工',
        basis: '根据目标范围、数据依赖和复用要求评估',
      },
      verification: { status: '未核实', evidence: '' },
      versions: [
        {
          id: `${taskId}_v1`,
          version: 1,
          title: task.title,
          body,
          acceptance: [...task.acceptance],
          createdAt,
          contentFingerprint: taskContentFingerprint({
            title: task.title,
            body,
            acceptance: task.acceptance,
          }),
        },
      ],
      sourceOccurrenceIds: [occurrenceId],
      sourceRecordId: `${taskId}_source`,
      sourceMessageId: `${taskId}_source`,
      sourceContentFingerprint: digest(body),
      sourceLabel: '需求讨论',
      formalTaskRecognized: true,
      recordingEligible: true,
      archived: false,
      createdAt,
      updatedAt: at(day, 610),
    };
  });
  workspace.tasks.push(...tasks);

  tasks[1].copiedAt = at(day, 615);

  const requirements: Requirement[] = definition.requirements.map(
    (requirement, index) => ({
      id: `${projectId}_R${String(index + 1).padStart(2, '0')}`,
      projectId,
      title: requirement.title,
      description: requirement.description,
      status: '已确认',
      scope: requirement.scope,
      acceptance: [...requirement.acceptance],
      pendingItems: [],
      featureModuleIds: [modules[requirement.module].id],
      taskIds: tasks
        .filter((task) =>
          task.requirementIds.includes(
            `${projectId}_R${String(index + 1).padStart(2, '0')}`,
          ),
        )
        .map((task) => task.id),
      clarificationAnswers: [],
      createdAt: at(day, 545 + index),
      updatedAt: at(day, 610),
    }),
  );
  workspace.requirements.push(...requirements);

  definition.exportGroups.forEach((group, groupIndex) => {
    const batchId = `${projectId}_B${String(groupIndex + 1).padStart(2, '0')}`;
    const selected = group.indexes.map((index) => tasks[index]);
    const record: ExportRecord = {
      id: batchId,
      batchId,
      projectId,
      type: '任务',
      filePath: '',
      fileName: `${definition.name}-${group.label}-B${String(groupIndex + 1).padStart(2, '0')}.md`,
      content: selected
        .map((task) => taskMarkdown(task, task.versions[0]))
        .join('\n\n---\n\n'),
      taskIds: selected.map((task) => task.id),
      versions: Object.fromEntries(selected.map((task) => [task.id, 1])),
      createdAt: at(day, 620 + groupIndex),
      snapshots: selected.map(exportSnapshot),
    };
    workspace.exports.push(record);
    selected.forEach((task) => {
      task.exportBatchId = batchId;
    });
  });

  definition.tasks.forEach((task, index) => {
    if (!task.receipt) return;
    const target = tasks[index];
    const receiptId = `${projectId}_receipt_T${String(index + 1).padStart(2, '0')}`;
    const receipt: ProjectProtocolRecord = {
      protocol: 'project-task-manager',
      version: 1,
      id: receiptId,
      projectId,
      sourceTool: target.conversationId.endsWith('C02') ? 'Qoder' : 'Codex',
      createdAt: at(day, 630 + index),
      contentVersion: 1,
      status: '已关联',
      kind: 'development-receipt',
      taskId: target.id,
      taskVersion: 1,
      contentFingerprint: taskContentFingerprint(target),
      exportBatchId: target.exportBatchId!,
      deliveryMethod: 'software-export',
      outcome: task.receipt.outcome,
      summary: task.receipt.summary,
      content: task.receipt.content,
    };
    workspace.protocolRecords!.push(receipt);
    target.developmentReceiptIds = [receiptId];
  });

  definition.proposals.forEach((proposal, index) => {
    const sourceTasks = proposal.sources.map((source) => tasks[source]);
    const mergeDraft = proposal.merge
      ? defaultMergeDraft(sourceTasks)
      : undefined;
    if (proposal.merge && mergeDraft) {
      mergeDraft.title = proposal.merge.title;
      mergeDraft.body = taskBody({
        ...sourceTasks[0],
        ...proposal.merge,
      });
      mergeDraft.acceptance = [
        ...new Set(sourceTasks.flatMap((task) => task.acceptance)),
      ];
      mergeDraft.dependencies = sourceTasks
        .flatMap((task) => task.dependencies)
        .filter((id) => !sourceTasks.some((task) => task.id === id));
      mergeDraft.featureModuleIds = [
        ...new Set(sourceTasks.flatMap((task) => task.featureModuleIds)),
      ];
    }
    workspace.proposals.push({
      id: `${projectId}_P${String(index + 1).padStart(2, '0')}`,
      projectId,
      type: proposal.type,
      title: proposal.title,
      reason: proposal.reason,
      evidence: proposal.evidence,
      impact: proposal.impact,
      diff: proposal.diff,
      sourceTaskIds: sourceTasks.map((task) => task.id),
      sourceVersions: Object.fromEntries(
        sourceTasks.map((task) => [task.id, 1]),
      ),
      requirementIds: [],
      featureModuleIds: [
        ...new Set(sourceTasks.flatMap((task) => task.featureModuleIds)),
      ],
      ...(mergeDraft ? { mergeDraft } : {}),
      status: '待审批',
      isDemo: true,
      createdAt: at(day, 640 + index),
      updatedAt: at(day, 640 + index),
    });
  });
}

export function createDemoWorkspace(defaultExportDirectory: string): Workspace {
  const workspace = emptyWorkspace('demo', defaultExportDirectory);
  workspace.presetDatasetVersion = PRESET_DATA_VERSION;
  workspace.protocolRecords = [];
  workspace.protocolIssues = [];
  workspace.projectChanges = [];
  workspace.outbox = [];
  workspace.analysisCaches = {};
  definitions.forEach((definition) => addProject(workspace, definition));
  workspace.currentProjectId = DEMO_PORTFOLIO_ID;
  return workspace;
}

function belongsToLegacyProject(
  item: { projectId: string },
  legacyProjectIds: ReadonlySet<string>,
): boolean {
  return legacyProjectIds.has(item.projectId);
}

/** 仅替换带旧稳定 ID 且 source=demo 的系统预置记录；按名称判断一律不允许。 */
export function migratePresetWorkspace(workspace: Workspace): boolean {
  if (
    workspace.kind !== 'demo' ||
    workspace.presetDatasetVersion === PRESET_DATA_VERSION
  )
    return false;

  // 已经是新数据集或曾由用户清空时，只补标记，绝不覆盖用户操作。
  if (
    workspace.projects.some((project) =>
      (PRESET_PROJECT_IDS as readonly string[]).includes(project.id),
    ) ||
    workspace.projects.every(
      (project) =>
        !(LEGACY_DEMO_PROJECT_IDS as readonly string[]).includes(project.id),
    )
  ) {
    workspace.presetDatasetVersion = PRESET_DATA_VERSION;
    return true;
  }

  const legacyProjects = workspace.projects.filter((project) =>
    (LEGACY_DEMO_PROJECT_IDS as readonly string[]).includes(project.id),
  );
  if (legacyProjects.some((project) => project.source !== 'demo')) {
    workspace.presetDatasetVersion = PRESET_DATA_VERSION;
    return true;
  }
  const legacyProjectIds = new Set<string>(
    legacyProjects.map((project) => project.id),
  );
  const baseline = createDemoWorkspace(
    workspace.settings.defaultExportDirectory,
  );
  const keepProject = (project: Project): boolean =>
    !legacyProjectIds.has(project.id);
  const legacyTask = (task: Task): boolean =>
    belongsToLegacyProject(task, legacyProjectIds) &&
    LEGACY_TASK_IDS.has(task.id);
  const legacyConversation = (conversation: Conversation): boolean =>
    belongsToLegacyProject(conversation, legacyProjectIds) &&
    LEGACY_CONVERSATION_IDS.has(conversation.id);

  workspace.projects = [
    ...workspace.projects.filter(keepProject),
    ...baseline.projects,
  ];
  workspace.conversations = [
    ...workspace.conversations.filter((item) => !legacyConversation(item)),
    ...baseline.conversations,
  ];
  workspace.tasks = [
    ...workspace.tasks.filter((item) => !legacyTask(item)),
    ...baseline.tasks,
  ];
  workspace.sourceOccurrences = workspace.sourceOccurrences.filter(
    (item) => !LEGACY_OCCURRENCE_IDS.has(item.id),
  );
  workspace.sourceOccurrences.push(...baseline.sourceOccurrences);
  workspace.requirements = [
    ...workspace.requirements.filter(
      (item) =>
        !(
          belongsToLegacyProject(item, legacyProjectIds) &&
          LEGACY_REQUIREMENT_IDS.has(item.id)
        ),
    ),
    ...baseline.requirements,
  ];
  workspace.featureModules = [
    ...workspace.featureModules.filter(
      (item) =>
        !(
          belongsToLegacyProject(item, legacyProjectIds) &&
          LEGACY_MODULE_IDS.has(item.id)
        ),
    ),
    ...baseline.featureModules,
  ];
  workspace.proposals = [
    ...workspace.proposals.filter(
      (item) =>
        !(
          belongsToLegacyProject(item, legacyProjectIds) &&
          LEGACY_PROPOSAL_IDS.has(item.id)
        ),
    ),
    ...baseline.proposals,
  ];
  workspace.exports = [
    ...workspace.exports.filter(
      (item) =>
        !(
          belongsToLegacyProject(item, legacyProjectIds) &&
          ['demo_portfolio_B01', 'demo_portfolio_B02'].includes(
            item.batchId || item.id,
          )
        ),
    ),
    ...baseline.exports,
  ];
  workspace.protocolRecords = [
    ...(workspace.protocolRecords || []).filter(
      (item) =>
        !(
          belongsToLegacyProject(item, legacyProjectIds) &&
          LEGACY_RECORD_IDS.has(item.id)
        ),
    ),
    ...(baseline.protocolRecords || []),
  ];
  workspace.analysisRuns = workspace.analysisRuns.filter(
    (item) =>
      !(
        belongsToLegacyProject(item, legacyProjectIds) &&
        LEGACY_RUN_IDS.has(item.id)
      ),
  );
  workspace.syncRuns = workspace.syncRuns.filter(
    (item) =>
      !(
        belongsToLegacyProject(item, legacyProjectIds) &&
        LEGACY_RUN_IDS.has(item.id)
      ),
  );
  workspace.operationLogs = workspace.operationLogs.filter(
    (item) => !belongsToLegacyProject(item, legacyProjectIds),
  );
  workspace.projectChanges = (workspace.projectChanges || []).filter(
    (item) => !belongsToLegacyProject(item, legacyProjectIds),
  );
  workspace.outbox = (workspace.outbox || []).filter(
    (item) => !belongsToLegacyProject(item, legacyProjectIds),
  );
  workspace.protocolIssues = (workspace.protocolIssues || []).filter(
    (item) => !belongsToLegacyProject(item, legacyProjectIds),
  );
  workspace.sourceExclusions = (workspace.sourceExclusions || []).filter(
    (item) => !belongsToLegacyProject(item, legacyProjectIds),
  );
  if (workspace.analysisCaches) {
    Object.keys(workspace.analysisCaches).forEach((key) => {
      if ([...legacyProjectIds].some((id) => key.includes(id)))
        delete workspace.analysisCaches![key];
    });
  }
  workspace.currentProjectId = workspace.projects.some(
    (project) =>
      project.id === workspace.currentProjectId &&
      project.accessStatus !== '已移除',
  )
    ? workspace.currentProjectId
    : baseline.currentProjectId;
  workspace.presetDatasetVersion = PRESET_DATA_VERSION;
  return true;
}

export type RecoveryScenario =
  | 'direct-completion'
  | 'partial-cart'
  | 'manual-without-receipt'
  | 'old-version-completion'
  | 'start-without-end';

export const RECOVERY_SCENARIO_EXPECTATIONS: Record<RecoveryScenario, string> =
  {
    'direct-completion':
      '1 项任务、0 条软件导出、2 条协议记录；保留未在软件导出事实。',
    'partial-cart': '1 项任务、0 条软件导出、2 条协议记录；剩余 1 类数量边界。',
    'manual-without-receipt':
      '1 项任务、0 条软件导出、0 条协议记录；完成情况未知。',
    'old-version-completion':
      '1 项任务、2 个版本、0 条软件导出；旧回执不覆盖新版周期要求。',
    'start-without-end':
      '1 项任务、0 条软件导出、1 条 execution-record 开始记录；保留 1 个待核对异常。',
  };

function isolatedProjectWorkspace(projectId: string): Workspace {
  const source = createDemoWorkspace('C:\\Downloads');
  const workspace = emptyWorkspace(
    'demo',
    source.settings.defaultExportDirectory,
  );
  workspace.presetDatasetVersion = PRESET_DATA_VERSION;
  workspace.currentProjectId = projectId;
  workspace.projects = source.projects.filter((item) => item.id === projectId);
  workspace.conversations = source.conversations.filter(
    (item) => item.projectId === projectId,
  );
  workspace.tasks = source.tasks.filter((item) => item.projectId === projectId);
  workspace.sourceOccurrences = source.sourceOccurrences.filter((item) =>
    workspace.conversations.some(
      (conversation) => conversation.id === item.conversationId,
    ),
  );
  workspace.requirements = source.requirements.filter(
    (item) => item.projectId === projectId,
  );
  workspace.featureModules = source.featureModules.filter(
    (item) => item.projectId === projectId,
  );
  workspace.proposals = source.proposals.filter(
    (item) => item.projectId === projectId,
  );
  workspace.exports = source.exports.filter(
    (item) => item.projectId === projectId,
  );
  workspace.protocolRecords = (source.protocolRecords || []).filter(
    (item) => item.projectId === projectId,
  );
  return workspace;
}

function directReceipt(input: {
  id: string;
  task: Task;
  taskVersion?: number;
  outcome: '完成' | '部分完成';
  summary: string;
  content: string;
}): DevelopmentReceiptRecord {
  const selectedVersion =
    input.taskVersion === undefined
      ? undefined
      : input.task.versions.find((item) => item.version === input.taskVersion);
  if (input.taskVersion !== undefined && !selectedVersion)
    throw new Error('恢复回执引用的任务版本不存在');
  const identity = taskDeliveryIdentity(input.task, selectedVersion);
  return {
    protocol: 'project-task-manager',
    version: 1,
    id: input.id,
    projectId: input.task.projectId,
    sourceTool: 'Codex',
    createdAt: '2026-11-27T09:00:00+08:00',
    contentVersion: 1,
    status: '已关联',
    kind: 'development-receipt',
    taskId: input.task.id,
    taskVersion: identity.taskVersion,
    contentFingerprint: identity.contentFingerprint,
    deliveryMethod: 'direct-file',
    outcome: input.outcome,
    summary: input.summary,
    content: input.content,
  };
}

function taskSpec(task: Task, contentVersion = 1): ProjectProtocolRecord {
  const selectedVersion =
    task.versions.find((item) => item.version === contentVersion) ||
    task.versions[0];
  const identity = taskDeliveryIdentity(task, selectedVersion);
  return {
    protocol: 'project-task-manager',
    version: 1,
    id: `${task.id}_fixture_spec_v${contentVersion}`,
    projectId: task.projectId,
    sourceTool: 'Codex',
    createdAt: '2026-11-27T08:00:00+08:00',
    contentVersion,
    status: '已关联',
    kind: 'task-spec',
    taskId: task.id,
    taskVersion: identity.taskVersion,
    contentFingerprint: identity.contentFingerprint,
    title: selectedVersion.title,
    content: selectedVersion.body,
    conversationId: task.conversationId,
  };
}

/** 独立离线恢复检查点，不进入正常三项目基线，也不增加界面模拟入口。 */
export function createRecoveryFixture(scenario: RecoveryScenario): Workspace {
  const workspace = isolatedProjectWorkspace(DEMO_PORTFOLIO_ID);
  let task: Task;
  if (scenario === 'old-version-completion') {
    workspace.projects = isolatedProjectWorkspace(DEMO_READING_ID).projects;
    workspace.currentProjectId = DEMO_READING_ID;
    const source = isolatedProjectWorkspace(DEMO_READING_ID);
    workspace.conversations = source.conversations;
    workspace.tasks = source.tasks.filter((item) => item.title === '提醒');
    workspace.sourceOccurrences = source.sourceOccurrences.filter((item) =>
      workspace.tasks.some(
        (task) => task.conversationId === item.conversationId,
      ),
    );
    workspace.requirements = source.requirements;
    workspace.featureModules = source.featureModules;
    workspace.proposals = source.proposals;
    workspace.exports = [];
    workspace.protocolRecords = [];
    task = workspace.tasks[0];
    const oldVersion = structuredClone(task.versions[0]);
    task.versions.push({
      ...oldVersion,
      id: `${task.id}_v2`,
      version: 2,
      body: `${oldVersion.body}\n\n## 本轮新增\n周期修改后重新计算下一次提醒，并覆盖每天、工作日和自定义星期。`,
      acceptance: [...oldVersion.acceptance, '周期变化后下次提醒时间正确'],
      createdAt: '2026-11-27T08:30:00+08:00',
    });
    task.versions[1].contentFingerprint = taskContentFingerprint(
      task.versions[1],
    );
    task.body = task.versions[1].body;
    task.acceptance = task.versions[1].acceptance;
    task.updatedAt = '2026-11-27T08:30:00+08:00';
    workspace.protocolRecords = [
      taskSpec(task, 1),
      directReceipt({
        id: `${task.id}_old_receipt`,
        task,
        taskVersion: 1,
        outcome: '完成',
        summary: '旧版固定时间提醒已完成。',
        content:
          '仅完成旧版每天固定时间提醒；不覆盖新版周期要求，也不代表验收通过。',
      }),
    ];
    task.developmentReceiptIds = [`${task.id}_old_receipt`];
  } else {
    const title =
      scenario === 'partial-cart'
        ? '购物车数量调整'
        : scenario === 'manual-without-receipt'
          ? '结算信息'
          : '商品搜索';
    workspace.tasks = workspace.tasks.filter((item) => item.title === title);
    workspace.exports = [];
    workspace.protocolRecords = [];
    workspace.proposals = [];
    task = workspace.tasks[0];
    if (scenario === 'direct-completion') {
      workspace.protocolRecords = [
        taskSpec(task),
        directReceipt({
          id: `${task.id}_direct_receipt`,
          task,
          outcome: '完成',
          summary: '工具已完成当前版本商品搜索。',
          content:
            '已实现名称和描述匹配、清空搜索与空态；未在软件导出，不代表验收通过。',
        }),
      ];
      task.status = '待验收';
      task.developmentReceiptIds = [`${task.id}_direct_receipt`];
    } else if (scenario === 'partial-cart') {
      workspace.protocolRecords = [
        taskSpec(task),
        directReceipt({
          id: `${task.id}_partial_receipt`,
          task,
          outcome: '部分完成',
          summary: '数量加减和小计重算已完成，边界处理未完成。',
          content:
            '剩余范围：手工输入越界、库存上限与删除边界；继续时不要重做正常数量调整。',
        }),
      ];
      task.status = '执行中';
      task.developmentReceiptIds = [`${task.id}_partial_receipt`];
    } else if (scenario === 'manual-without-receipt') {
      task.copiedAt = '2026-11-27T08:00:00+08:00';
    } else {
      const identity = taskDeliveryIdentity(task);
      const start: ExecutionRecord = {
        protocol: 'project-task-manager',
        version: 1,
        id: `${task.id}_execution_start`,
        projectId: task.projectId,
        sourceTool: 'Codex',
        createdAt: '2026-11-27T09:00:00+08:00',
        contentVersion: 1,
        status: '已关联',
        kind: 'execution-record',
        taskId: task.id,
        taskVersion: identity.taskVersion,
        contentFingerprint: identity.contentFingerprint,
        phase: '开始',
        summary: '工具已开始检查商品搜索。',
        content: '只有开始标记，没有结束记录；执行结果保持未知。',
      };
      workspace.protocolRecords = [taskSpec(task), start];
      task.executionRecordIds = [start.id];
      workspace.protocolIssues = [
        {
          id: `${task.id}_start_without_end`,
          projectId: task.projectId,
          kind: 'execution-record',
          code: 'partial',
          status: '待核对',
          message: '工具端存在开始标记但无结束记录；按未知处理，不永久锁死。',
          createdAt: '2026-11-27T09:00:00+08:00',
          lastSeenAt: '2026-11-27T09:00:00+08:00',
        },
      ];
    }
  }
  workspace.syncRuns.push({
    id: `recovery_${scenario}`,
    projectId: task.projectId,
    mode: 'startup',
    status: '成功',
    detail: `离线恢复检查点：${RECOVERY_SCENARIO_EXPECTATIONS[scenario]}`,
    createdAt: '2026-11-27T09:00:00+08:00',
  });
  return workspace;
}

export function applyDemoScenario(
  workspace: Workspace,
  scenario: 'history-refresh' | 'incremental-task' | 'tool-confirmation',
): string {
  if (workspace.kind !== 'demo') throw new Error('演示场景只能用于演示工作区');
  const projectId = DEMO_PORTFOLIO_ID;
  if (scenario === 'tool-confirmation')
    return '当前离线数据未调用真实工具，连接状态保持不变。';
  const id =
    scenario === 'history-refresh'
      ? `${projectId}_legacy_category`
      : `${projectId}_T13`;
  if (workspace.tasks.some((task) => task.id === id))
    return scenario === 'history-refresh'
      ? '旧任务已存在，本次未重复新增。'
      : '新增任务已存在，本次未重复新增。';
  const conversation = workspace.conversations.find(
    (item) => item.id === DEMO_CONVERSATION_IDS.preparation,
  )!;
  const body =
    scenario === 'history-refresh'
      ? '接入前的旧版分类任务，仅作为历史材料，不进入当前有效任务范围。'
      : taskBody({
          goal: '让访客理解搜索无结果并方便修改条件。',
          scope: '空结果说明、清空搜索和返回分类。',
          reuse: '复用商品搜索与现有空态组件。',
          limit: '只处理本地搜索，不推荐无关商品。',
        });
  const occurrenceId = `${id}_occurrence`;
  conversation.sourceMessages?.push({
    id: `${id}_message`,
    role: 'user',
    content: body,
    createdAt: at('27', 600),
  });
  workspace.sourceOccurrences.push({
    id: occurrenceId,
    conversationId: conversation.id,
    sourceTool: 'Codex',
    sourceRecordId: `${id}_message`,
    importedAt: at('27', 600),
    sourceFingerprint: digest(body),
    sourceContentFingerprint: digest(body),
    sourceSnapshot: body,
  });
  workspace.tasks.push({
    id,
    projectId,
    conversationId: conversation.id,
    title: scenario === 'history-refresh' ? '旧版分类任务' : '搜索无结果提示',
    body,
    acceptance:
      scenario === 'history-refresh'
        ? ['历史分类页面']
        : ['无结果提示清楚', '可清空搜索条件'],
    dependencies: scenario === 'history-refresh' ? [] : [DEMO_TASK_IDS[2]],
    requirementIds: [],
    featureModuleIds: [],
    status: '待执行',
    difficulty: {
      level: '信息不足',
      source: '未评估',
      basis: '内部离线检查点',
    },
    verification: { status: '未核实', evidence: '' },
    versions: [
      {
        id: `${id}_v1`,
        version: 1,
        title:
          scenario === 'history-refresh' ? '旧版分类任务' : '搜索无结果提示',
        body,
        acceptance:
          scenario === 'history-refresh'
            ? ['历史分类页面']
            : ['无结果提示清楚', '可清空搜索条件'],
        createdAt: at('27', 600),
        contentFingerprint: taskContentFingerprint({
          title:
            scenario === 'history-refresh' ? '旧版分类任务' : '搜索无结果提示',
          body,
          acceptance:
            scenario === 'history-refresh'
              ? ['历史分类页面']
              : ['无结果提示清楚', '可清空搜索条件'],
        }),
      },
    ],
    sourceOccurrenceIds: [occurrenceId],
    sourceRecordId: `${id}_message`,
    sourceMessageId: `${id}_message`,
    formalTaskRecognized: scenario === 'history-refresh' ? undefined : true,
    recordingEligible: scenario !== 'history-refresh',
    archived: scenario === 'history-refresh',
    createdAt: at('27', 600),
    updatedAt: at('27', 600),
  });
  return scenario === 'history-refresh'
    ? '旧任务已作为历史材料保留，不增加有效任务。'
    : '旧对话新增 1 项任务，重复执行不会再次新增。';
}
