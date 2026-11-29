/**
 * 棋谱研习领域模型与内置原创教学棋例：
 * - 全部棋例为项目原创 19 路教学局面，不引入任何第三方棋谱、外部 SGF 或历史评注。
 * - 所有主线快照与试下结果严格通过 `createRulePosition` / `playRuleAction` 生成，
 *   确保每一步（含提子）合法，且绝不改写既有领域规则语义。
 * - 研习点提问严格围绕盘面观察，不泄露示范着坐标；揭示后才提供示范着坐标与原创编辑讲解
 *   （分别说明棋形与棋势）。
 */

import { BOARD_SIZE, formatCoordinate, type Color } from './board';
import { createRulePosition, playRuleAction, type RulePosition } from './rules';

/** 研习主题分类。 */
export type StudyTheme = 'direction' | 'connection' | 'thickness';

/** 研习点：对应主线中「完成 checkpointStep 手后的盘面」，示范着为 checkpointStep + 1 手。 */
export type StudyCheckpoint = Readonly<{
  id: string;
  /** 停顿前的已完成手数（0 <= checkpointStep < moves.length）；揭示后前进到 checkpointStep + 1。 */
  step: number;
  /** 简短标题（不含示范着坐标）。 */
  title: string;
  /** 观察任务提问（不泄露示范着坐标与结论）。 */
  question: string;
  /** 观察线索（只提示看哪些棋块或区域，不暗示落点）。 */
  observationCue: string;
  /** 原创编辑讲解：揭示后展示，明确区分棋形、棋势与思考边界。 */
  explanation: Readonly<{
    /** 一句话概述示范着意图（原创编辑说明，非棋手原话或唯一正解）。 */
    summary: string;
    /** 棋形视角：连接、断点、气数或提子变化。 */
    shape: string;
    /** 棋势视角：外势、厚薄、先后手或全局方向。 */
    influence: string;
    /** 局限与提示：避免把示范着误认为唯一解或 AI 最优。 */
    caveat: string;
  }>;
}>;

/** 内置原创棋例定义（原始数据，随后经规则引擎编译为合法快照序列）。 */
export type StudyLessonDefinition = Readonly<{
  id: string;
  title: string;
  theme: StudyTheme;
  themeLabel: string;
  difficulty: string;
  durationHint: string;
  summary: string;
  /** 版权与来源声明：明确为项目原创教学局面。 */
  sourceLabel: string;
  editorLabel: string;
  /** 主线着法坐标序列（从空盘黑先交替，使用棋盘标准坐标如 D4、Q16）。 */
  moveCoordinates: readonly string[];
  /** 教学停顿点（按手数升序）。 */
  checkpoints: readonly StudyCheckpoint[];
}>;

/** 编译后的合法研习课程：每一步都持有不可变 `RulePosition` 快照。 */
export type StudyLesson = Readonly<{
  id: string;
  title: string;
  theme: StudyTheme;
  themeLabel: string;
  difficulty: string;
  durationHint: string;
  summary: string;
  sourceLabel: string;
  editorLabel: string;
  /** 主线着法序号（长度 = N）。 */
  moves: readonly number[];
  /** 主线快照序列（长度 = N + 1，snapshots[0] 为空盘，snapshots[k] 为第 k 手后）。 */
  snapshots: readonly RulePosition[];
  /** 主线全程合计提子数（用于校验棋例是否确含合法提子）。 */
  totalCaptures: number;
  checkpoints: readonly StudyCheckpoint[];
}>;

const COLUMN_LETTERS = 'ABCDEFGHJKLMNOPQRST';

/** 把标准 19 路坐标（如 D4、Q16）解析为 0..360 的行优先序号。 */
export function parseCoordinate(coordinate: string): number {
  const normalized = coordinate.trim().toUpperCase();
  const match = /^([A-HJ-T])(1[0-9]|[1-9])$/.exec(normalized);
  if (match === null) {
    throw new RangeError(`非法 19 路棋盘坐标：${coordinate}`);
  }
  const colLetter = match[1]!;
  const rowNumber = Number(match[2]!);
  const column = COLUMN_LETTERS.indexOf(colLetter);
  const row = BOARD_SIZE - rowNumber;
  return row * BOARD_SIZE + column;
}

/**
 * 经现有规则引擎 `playRuleAction` 逐步生成课程快照；
 * 任何非法着法或越界停顿点都会立即抛错，保证内置数据零隐患。
 */
export function compileStudyLesson(definition: StudyLessonDefinition): StudyLesson {
  const moves: number[] = [];
  const snapshots: RulePosition[] = [createRulePosition()];

  for (let i = 0; i < definition.moveCoordinates.length; i++) {
    const coord = definition.moveCoordinates[i]!;
    const index = parseCoordinate(coord);
    const current = snapshots[snapshots.length - 1]!;
    const result = playRuleAction(current, index);
    if (!result.ok) {
      throw new Error(
        `研习棋例「${definition.id}」第 ${i + 1} 手 ${coord} 不合法：${result.reason}`,
      );
    }
    moves.push(index);
    snapshots.push(result.position);
  }

  for (const checkpoint of definition.checkpoints) {
    if (
      !Number.isInteger(checkpoint.step) ||
      checkpoint.step < 0 ||
      checkpoint.step >= moves.length
    ) {
      throw new RangeError(
        `研习棋例「${definition.id}」停顿点 ${checkpoint.id} 手数越界：${checkpoint.step}`,
      );
    }
  }

  const finalSnapshot = snapshots[snapshots.length - 1]!;
  const totalCaptures = finalSnapshot.captures.black + finalSnapshot.captures.white;

  return Object.freeze({
    id: definition.id,
    title: definition.title,
    theme: definition.theme,
    themeLabel: definition.themeLabel,
    difficulty: definition.difficulty,
    durationHint: definition.durationHint,
    summary: definition.summary,
    sourceLabel: definition.sourceLabel,
    editorLabel: definition.editorLabel,
    moves: Object.freeze(moves),
    snapshots: Object.freeze(snapshots),
    totalCaptures,
    checkpoints: Object.freeze(definition.checkpoints.map((cp) => Object.freeze(cp))),
  });
}

/** 获取指定停顿点的示范着信息（仅在揭示后向用户展示）。 */
export function getCheckpointDemoMove(
  lesson: StudyLesson,
  checkpoint: StudyCheckpoint,
): Readonly<{ stepNumber: number; index: number; coordinate: string; color: Color }> {
  const index = lesson.moves[checkpoint.step];
  const afterSnapshot = lesson.snapshots[checkpoint.step + 1];
  if (index === undefined || afterSnapshot === undefined || afterSnapshot.lastAction === null) {
    throw new RangeError(`停顿点 ${checkpoint.id} 缺少对应示范着`);
  }
  return Object.freeze({
    stepNumber: checkpoint.step + 1,
    index,
    coordinate: formatCoordinate(index),
    color: afterSnapshot.lastAction.color,
  });
}

/**
 * 3 个内置原创 19 路教学棋例：
 * 1. 布局方向：星位小飞守角与大场方向呼应（10 手，2 个研习点）
 * 2. 连接与断点：边角靠扳冲断与合法提子（11 手，含第 9 手黑提白一子，2 个研习点）
 * 3. 厚薄与取舍：边部夹攻弃子取势与转向（12 手，2 个研习点）
 */
export const STUDY_LESSON_DEFINITIONS: readonly StudyLessonDefinition[] = Object.freeze([
  {
    id: 'opening-direction',
    title: '一 · 挂角方向与大场呼应',
    theme: 'direction',
    themeLabel: '布局方向',
    difficulty: '入门 / 初级',
    durationHint: '约 3 分钟',
    summary: '在三连星与挂角定型之间，观察两角子力如何配合，判断应该从哪一侧展开大场。',
    sourceLabel: '项目原创教学局面（非第三方棋谱）',
    editorLabel: '项目编辑原创讲解',
    moveCoordinates: [
      'Q16', // 1 黑 右上星位
      'D4',  // 2 白 左下星位
      'Q4',  // 3 黑 右下星位
      'D16', // 4 白 左上星位
      'F3',  // 5 黑 小飞挂左下白星
      'C6',  // 6 白 一间高夹（偏左边展开）
      'D3',  // 7 黑 进角试应手
      'C3',  // 8 白 挡在左边
      'Q10', // 9 黑 右边星位成三连星，与右侧两角遥相呼应
      'F16', // 10 白 左上小飞守角，兼顾上边与左边白子
    ],
    checkpoints: [
      {
        id: 'opening-cp-1',
        step: 4,
        title: '研习点 1 · 挂角或占边',
        question: '四角各占星位后，轮到黑棋第 5 手。你准备从哪一角展开试探，还是直接占边？',
        observationCue: '先比较左右两条边的配置：黑在右侧已有上下两颗星位，白在左侧同样各占两角。',
        explanation: {
          summary: '示范着黑 5 选择挂左下白角，先向白棋左侧阵势施压，同时测试白棋愿意往哪一边发展。',
          shape: '星位小飞挂保持了二路进角与三路拆边的双重弹性，局部轻灵、不急于定死形状。',
          influence: '从全局方向看，黑棋右边天然有两星配合；先挂白角既可限制白方左下连片，又为后续占右边埋下伏笔。',
          caveat: '布局阶段并无唯一答案，直接拆边或挂左上角同样是常见思路，此处示范仅用于体会「子力配合方向」。',
        },
      },
      {
        id: 'opening-cp-2',
        step: 8,
        title: '研习点 2 · 局部暂缓还是转大场',
        question: '左下局部交换后轮到黑棋第 9 手。你会继续在左下纠缠，还是把目光转向全盘最宽的边？',
        observationCue: '看看盘面右侧上下两颗黑星位之间：整条右边目前空旷无阻。',
        explanation: {
          summary: '示范着黑 9 脱先占右边中腹星位，把右上与右下两颗黑星连成呼应之势。',
          shape: '左下黑两子虽未完全安定，但留有角部与下边余味；此时在右边落单子即与两角构成宽大阵型，子效更高。',
          influence: '全盘重心立刻向右边集中，同时遥制中腹；相比在左下多走一手低位交换，大场对全盘势力的辐射更广。',
          caveat: '若白棋后续强攻左下黑子，黑方也须准备治孤。是否脱先取决于你对局部轻重与大场价值的权衡。',
        },
      },
    ],
  },
  {
    id: 'connection-and-cut',
    title: '二 · 断点紧气与借提连接',
    theme: 'connection',
    themeLabel: '连接 / 断点',
    difficulty: '初级 / 进阶',
    durationHint: '约 4 分钟',
    summary: '在左上接触战里识别关键断点与气数变化，体会通过合法提子化碎为整的棋形感。',
    sourceLabel: '项目原创教学局面（非第三方棋谱）',
    editorLabel: '项目编辑原创讲解',
    moveCoordinates: [
      'D16', // 1 黑 左上星
      'Q4',  // 2 白 右下星
      'E15', // 3 黑 靠向中腹一子，留出虎口形状
      'E16', // 4 白 贴在黑两子之间试探断点
      'E17', // 5 黑 扳住上侧，紧住白 E16 两气（仅余 F16）
      'D15', // 6 白 反断黑棋，形成交叉缠斗
      'C15', // 7 黑 立下护住左边并保住 D16 出路
      'D14', // 8 白 长出，威胁压迫下侧，同时忽略 E16 只剩 F16 一气
      'F16', // 9 黑 合法提掉白 E16 一子！连回 D16-E17-E15 一体
      'C16', // 10 白 补在角侧，顺势做活角部
      'C17', // 11 黑 扳头定型，稳固上边联络与外势
    ],
    checkpoints: [
      {
        id: 'connection-cp-1',
        step: 6,
        title: '研习点 1 · 面对反断的棋形应对',
        question: '白棋反断切入后轮到黑棋第 7 手。你会优先护住外侧哪一块的连接，还是直接去紧对手的气？',
        observationCue: '仔细数清左上交叉点附近每一小块黑子与白子的气数，留意谁的出路最窄。',
        explanation: {
          summary: '示范着黑 7 先从外侧立下，把被切断的黑子稳住，同时保持对中心孤子的压力。',
          shape: '棋形出现交叉断点时，先护住自身关键棋筋与联络通道，可以避免双方对杀时自己先气紧。',
          influence: '稳住边侧后，黑棋既压低白棋向左边延伸的势头，又保留了下一步顺势提子的余味。',
          caveat: '近身战斗往往存在多种顺序（如先直接提子再补断），你可以点击「揭示」后自行试下对比。',
        },
      },
      {
        id: 'connection-cp-2',
        step: 8,
        title: '研习点 2 · 借合法提子化碎为整',
        question: '白棋选择向外长出后，轮到黑棋第 9 手。盘面上有一颗气数已尽的白子正在割裂黑棋，你打算怎么处理？',
        observationCue: '逐一检查左上交战区里白棋孤子的剩余气数：它还剩几口外气？提掉后会发生什么连接变化？',
        explanation: {
          summary: '示范着黑 9 直接收尽最后一气、合法提掉割裂中央的白子，让原本分离的几颗黑子瞬间连成厚实一体。',
          shape: '提掉楔入内部的敌子不仅消除了所有相邻断点，还自然留出眼形空间，是最典型的「提子联络」好形。',
          influence: '原本四散的局部子力一旦贯通，向外辐射的势力立刻连成一片，白棋后续只能转入守角。',
          caveat: '实战中提子并非总是急所，仍需确认是否会被对手在外围借用先手；此例重在感受「提子与连接」的关系。',
        },
      },
    ],
  },
  {
    id: 'thickness-and-trade',
    title: '三 · 厚薄判断与弃取转向',
    theme: 'thickness',
    themeLabel: '厚薄 / 取舍',
    difficulty: '中级入门',
    durationHint: '约 4 分钟',
    summary: '面对对手厚壁与实地诱惑，区分该靠近还是远离厚势，体会舍小就大的取舍节奏。',
    sourceLabel: '项目原创教学局面（非第三方棋谱）',
    editorLabel: '项目编辑原创讲解',
    moveCoordinates: [
      'Q16', // 1 黑
      'D4',  // 2 白
      'Q4',  // 3 黑
      'D16', // 4 白
      'O17', // 5 黑 小飞守角
      'Q14', // 6 白 逼挂右边
      'O15', // 7 黑 飞压，强调外势厚味
      'R14', // 8 白 靠边稳住根基
      'N14', // 9 黑 继续向中腹成厚壁
      'R11', // 10 白 顺右边拆二，避开厚壁正面碰撞
      'D10', // 11 黑 趁厚势发挥转向左边分投/夹击
      'F4',  // 12 白 守住左下角实地，形成厚薄互换的全局均衡
    ],
    checkpoints: [
      {
        id: 'thickness-cp-1',
        step: 8,
        title: '研习点 1 · 补厚外势还是贪取边空',
        question: '右上定型进行至第 8 手后轮到黑棋第 9 手。你会继续补强外侧形状，还是急于去争边路小空？',
        observationCue: '观察右上黑棋外侧两子是否已足够完整，以及白棋在右边是否已基本立稳。',
        explanation: {
          summary: '示范着黑 9 在外侧补强，把右上局部走成完整厚壁，不给白棋反冲留断点。',
          shape: '外侧补一手后，黑棋几颗子彼此照应、无明显断点，避免后续战斗中被对手借劲反攻。',
          influence: '这手厚势把影响辐射到上边与中腹，使后续在左侧或下边开展主动进攻时有了可靠后盾。',
          caveat: '厚势本身不等于直接实地，只有在后续大场或进攻中借势发挥，才算兑现价值。',
        },
      },
      {
        id: 'thickness-cp-2',
        step: 10,
        title: '研习点 2 · 远离厚势的全局转向',
        question: '白棋在右边稳住后轮到黑棋第 11 手。右上厚壁已经成形，下一步你更倾向继续在右边追击，还是转向开阔的左边？',
        observationCue: '比较右边与左边：右边白棋已有根基且空间压缩，而左边白棋两角之间留有大片空档。',
        explanation: {
          summary: '示范着黑 11 果断离开已经定型的右上，转向左边开阔地带分投，既限制白棋左侧连片，又遥接中腹厚势。',
          shape: '在宽阔边线单子出头，左右均有拆边空间，进退自如，比在对手已安定处硬攻更轻盈。',
          influence: '围棋常说「厚势莫近」与「转向大场」：右上厚壁已在远方提供支援，转向左边能让全盘子力重新呼吸。',
          caveat: '这里展示的是「取舍思路」之一；若对手右边仍明显薄弱，继续施压也是合理分支。',
        },
      },
    ],
  },
]);

export const STUDY_LESSONS: readonly StudyLesson[] = Object.freeze(
  STUDY_LESSON_DEFINITIONS.map(compileStudyLesson),
);
