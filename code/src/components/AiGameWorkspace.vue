<script setup lang="ts">
/**
 * 人机对局工作区（支持多局 SQLite 存档与续下）：
 *
 * 核心流程与边界：
 * - 进入工作区不自动 POST 建空局；用户可点击「继续上局」、在「我的棋局」列表里任选一盘，
 *   或在选好执子与棋力后点击「新开一局」创建独立记录（旧局永远不被覆盖）。
 * - 玩家落子/停着先串行保存再请求 KataGo 应手；AI 响应后再保存；保存中/保存失败/409 冲突
 *   在界面清晰可见，并提供「重试保存」与「重新载入」恢复入口。
 * - 已结束棋局可随时打开查看盘面与数子结果，认输或归档均不丢失记录。
 * - 离开工作区或切换棋局时立即中止在途请求并清空待写队列，防止串写。
 */

import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue';

import type { GameFilter, GameRecord } from '../api/gamesClient';
import type { AiLevel } from '../api/katagoClient';
import { useAiGame } from '../composables/useAiGame';
import { useGameLibrary } from '../composables/useGameLibrary';
import { DEFAULT_AI_SETUP, HANDICAP_OPTIONS, KOMI_OPTIONS, type AiGameSetup } from '../domain/aiGameRules';
import type { Color } from '../domain/board';
import { createBoard, formatCoordinate } from '../domain/board';
import { calculateInfluence, calculateMoveDelta } from '../domain/influence';
import {
  AI_LEVEL_OPTIONS,
  defaultAiLevel,
  getAiLevelOption,
  isAiLevelAvailable,
} from '../ui/aiLevels';
import {
  formatGameTime,
  gameLevelLabel,
  gameMoveCountLabel,
  gamePlayerSideLabel,
  gameStatusLabel,
} from '../ui/gameLibraryPresentation';
import { summarizeInfluence } from '../ui/influenceSummary';
import { countChangedPoints, type DisplayMode } from '../ui/presentation';
import { actionLabel, failureMessage } from '../ui/rulePresentation';
import type { StoneStyle } from '../ui/stoneStyle';
import { handleSuggestionShortcut } from '../ui/suggestionShortcut';
import AreaScorePanel from './AreaScorePanel.vue';
import ForceBalancePanel from './ForceBalancePanel.vue';
import GameLibraryDialog from './GameLibraryDialog.vue';
import GoBoard from './GoBoard.vue';
import StatusNotice from './StatusNotice.vue';
import SuggestionPanel from './SuggestionPanel.vue';

const props = defineProps<{
  fitHeight: boolean;
  stoneStyle: StoneStyle;
  /** 返回按钮上的上下文标签（例如「自由试摆」「黑白轮流」「规则对局」「主界面」）。 */
  returnLabel: string;
  /** 返回按钮的去向：从主工作区进入时回原模式，从主界面进入时回主界面。 */
  returnTarget: 'home' | 'workspace';
}>();

const emit = defineEmits<{
  exit: [];
  /** 直接返回主界面（从主工作区进入人机时提供）；棋局已写入本机棋局库，重进可继续上局。 */
  home: [];
}>();

/** 返回按钮提示文案随去向变化。 */
const backTitle =
  props.returnTarget === 'home' ? '返回主界面（Esc 快捷键）' : '返回原工作区（Esc 快捷键）';

/** 从主界面直接进来时只需「返回主界面」；棋局已落库，盘面不会丢。 */
const backLabel =
  props.returnTarget === 'home' ? '返回主界面' : `返回${props.returnLabel}（保留原盘面）`;

const library = useGameLibrary();

const ai = useAiGame({
  onRecordSynced(record) {
    library.upsertRecord(record);
  },
});

/** 新局表单草稿（与当前已打开棋局解耦，改草稿不会改动或覆盖已打开的棋局）。 */
const newGameColor = shallowRef<Color>('black');
const newGameLevel = shallowRef<AiLevel>('practice');
const newGameHandicap = shallowRef<AiGameSetup['handicap']>(DEFAULT_AI_SETUP.handicap);
const newGameKomi = shallowRef<AiGameSetup['komi']>(DEFAULT_AI_SETUP.komi);
let newGameLevelExplicit = false;

/** 正在载入的目标棋局 ID（供列表按钮展示载入态）。 */
const loadingGameId = shallowRef<string | null>(null);

const newGameSettingsOpen = shallowRef(false);
const libraryOpenError = shallowRef('');

const boardRef = useTemplateRef<InstanceType<typeof GoBoard>>('boardRef');
const suggestionRef = useTemplateRef<InstanceType<typeof SuggestionPanel>>('suggestionRef');
const backBtnRef = useTemplateRef<HTMLButtonElement>('backBtnRef');
const libraryBtnRef = useTemplateRef<HTMLButtonElement>('libraryBtnRef');

/** 棋局库 dialog 打开状态 */
const libraryDialogOpen = shallowRef(false);

/**
 * 进入焦点：在 `onMounted` 里聚焦棋盘。
 * 本组件处在 `Transition mode="out-in"` 内，在 `setup` 期用 `nextTick` 时棋盘 SVG
 * 还没进 DOM，`focus()` 会把焦点留在 `body`；只在首屏自动聚焦一次，不动用户后续选择。
 */
onMounted(() => boardRef.value?.focusBoard());

onBeforeUnmount(() => {
  ai.cancelPending();
  library.cancelPending();
});

defineExpose({
  focusAiEntry,
});

function focusAiEntry(): void {
  backBtnRef.value?.focus({ preventScroll: true });
}

function openLibraryDialog(): void {
  libraryOpenError.value = '';
  libraryDialogOpen.value = true;
}

function closeLibraryDialog(): void {
  libraryDialogOpen.value = false;
}

// Esc 快捷键返回原工作区；H 快捷键请求「推荐一手」（与侧栏按钮同一动作）
function onWorkspaceKeydown(evt: KeyboardEvent): void {
  if (evt.defaultPrevented) {
    return;
  }
  if (evt.key === 'Escape') {
    // 棋局库对话框打开时 Esc 归对话框自己处理。
    if (!libraryDialogOpen.value && !evt.ctrlKey && !evt.metaKey && !evt.altKey) {
      onExit();
    }
    return;
  }
  // 只问一手：不落子、不停着、不存档，也不移动焦点。
  // 「能不能请求」由面板的 canRequest 决定；对话框/输入框/IME/长按/修饰键由判定模块退让。
  if (
    handleSuggestionShortcut(evt, {
      enabled: !libraryDialogOpen.value,
      canRequest: suggestionRef.value?.canRequest === true,
      request: requestHintSuggestion,
    })
  ) {
    evt.preventDefault();
  }
}

/** H 快捷键的执行体：直接调用面板暴露的请求动作，与按钮点击共享同一个入口。 */
function requestHintSuggestion(): void {
  suggestionRef.value?.requestSuggestion();
}

onMounted(() => document.addEventListener('keydown', onWorkspaceKeydown));
onBeforeUnmount(() => document.removeEventListener('keydown', onWorkspaceKeydown));

const EMPTY_BOARD = createBoard([]);

/** 势力图层与手数：独立于主工作区，默认全盘势力、关闭手数。 */
const displayMode = shallowRef<DisplayMode>('full');
const showNumbers = shallowRef(false);

const DISPLAY_OPTIONS = [
  { value: 'full', label: '全盘势力' },
  { value: 'delta', label: '仅本手变化' },
  { value: 'hidden', label: '隐藏' },
] as const satisfies readonly { value: DisplayMode; label: string }[];

const COLOR_OPTIONS = [
  { value: 'black', label: '我执黑' },
  { value: 'white', label: '我执白' },
] as const satisfies readonly { value: Color; label: string }[];

/** 认输二次确认。 */
const confirmingResign = shallowRef(false);
const confirmResignRef = useTemplateRef<HTMLButtonElement>('confirmResignRef');

const hasActiveGame = computed(() => ai.activeRecord.value !== null);
/**
 * 指导建议在棋盘上的标记点：**纯显示**，由 `SuggestionPanel` 的通知驱动。
 * 它不参与落子判定；玩家要照做仍是自己点那个交叉点。
 */
const suggestedPoint = shallowRef<number | null>(null);

function onSuggestedMove(move: number | null): void {
  suggestedPoint.value = move;
}
const currentLevelOption = computed(() => getAiLevelOption(ai.level.value));
const newGameLevelOption = computed(() => getAiLevelOption(newGameLevel.value));
const isEngineReady = computed(() => ai.engineStatus.value === 'ready');
const showHumanUnavailableHint = computed(
  () => isEngineReady.value && !ai.humanReady.value,
);

function isLevelOptionDisabled(optionLevel: AiLevel): boolean {
  return isEngineReady.value && !isAiLevelAvailable(optionLevel, ai.humanReady.value);
}

/** 本地交互提示（例如非法点提示、进入数子提示）。 */
const notice = shallowRef('');
const noticeTone = shallowRef<'error' | 'info' | 'success'>('info');

function setNotice(text: string, tone: 'error' | 'info' | 'success' = 'info'): void {
  notice.value = text;
  noticeTone.value = tone;
}

function clearNotice(): void {
  notice.value = '';
  noticeTone.value = 'info';
}

const influence = computed(() => calculateInfluence(ai.board.value));
const moveDelta = computed(() =>
  calculateMoveDelta(ai.previousBoard.value ?? EMPTY_BOARD, ai.board.value),
);
const forceSummary = computed(() => summarizeInfluence(ai.board.value, influence.value));
const changedPointsCount = computed(() => countChangedPoints(moveDelta.value));

const markDead = computed(() => ai.canMarkDead.value);
const boardReadOnly = computed(() => ai.isBoardLocked.value && !markDead.value);

const canCreateNewGame = computed(
  () =>
    !library.isUnavailable.value &&
    !ai.isCreatingGame.value &&
    !ai.isLoadingGame.value &&
    (!isEngineReady.value || isAiLevelAvailable(newGameLevel.value, ai.humanReady.value)),
);

const recentActiveGame = computed(() => library.recentActiveGame.value);
const canContinueRecent = computed(
  () =>
    recentActiveGame.value !== null &&
    recentActiveGame.value.id !== ai.activeGameId.value &&
    !ai.isLoadingGame.value,
);

type StatusTone = 'ready' | 'thinking' | 'warning' | 'error' | 'done';

const statusBanner = computed<Readonly<{ tone: StatusTone; title: string; detail: string }>>(() => {
  if (ai.isCreatingGame.value) {
    return {
      tone: 'thinking',
      title: '正在创建新棋局…',
      detail: '将在本机棋局库中建立独立存档，不覆盖任何旧局。',
    };
  }

  if (ai.isLoadingGame.value) {
    return {
      tone: 'thinking',
      title: '正在载入棋局…',
      detail: '正在恢复盘面、手数、提子与对局状态。',
    };
  }

  if (!hasActiveGame.value) {
    if (library.isUnavailable.value) {
      return {
        tone: 'error',
        title: '本机棋局库服务不可用',
        detail: '当前未连接到本地存档服务（若是纯静态部署则仅支持试摆/规则/研习模式）。',
      };
    }
    if (recentActiveGame.value !== null) {
      return {
        tone: 'ready',
        title: '尚未打开棋局',
        detail: `可点击「继续上局」恢复「${recentActiveGame.value.title}」，或在棋局库中任选一盘。`,
      };
    }
    return {
      tone: 'ready',
      title: '尚未打开棋局',
      detail: '在下方选择执子与棋力后点击「新开一局」，每盘棋都会独立保存在本机。',
    };
  }

  if (ai.isConflict.value) {
    return {
      tone: 'error',
      title: '检测到修订冲突 · 已停止写入',
      detail:
        ai.saveError.value?.message ??
        '这盘棋已在其他标签页更新，请点击「重新载入」获取最新进度，避免覆盖已保存内容。',
    };
  }

  if (ai.saveStatus.value === 'error') {
    return {
      tone: 'error',
      title: '保存失败 · 当前改动未入库',
      detail:
        ai.saveError.value?.message ??
        '当前盘面尚未确认保存到本机数据库，请点击「重试保存」或「重新载入」。',
    };
  }

  if (ai.phase.value === 'resigned') {
    const loser = ai.resignedBy.value === 'black' ? '黑方' : '白方';
    const winner = ai.resignedBy.value === 'black' ? '白方（KataGo）' : '黑方（KataGo）';
    return {
      tone: 'done',
      title: '对局已结束 · 中盘认输',
      detail: `${loser}认输，${winner}中盘胜。本局已保留在棋局库，可随时查看或另开新局。`,
    };
  }

  if (ai.phase.value === 'confirmed') {
    return {
      tone: 'done',
      title: '对局已结束 · 计分已确认',
      detail: '本局已保存在「已结束」列表；可在右侧返回修改死子，或另开一局。',
    };
  }

  if (ai.phase.value === 'finished') {
    return {
      tone: 'done',
      title: ai.scoringReason.value === 'ai-pass-streak' ? 'KataGo 连续三回合停着 · 待数子' : '双方连续停着 · 待数子',
      detail: '请在棋盘上点击死子并在右侧确认计分，死子标记会自动保存为草稿。',
    };
  }

  if (ai.engineStatus.value === 'idle' || ai.engineStatus.value === 'checking') {
    return {
      tone: 'thinking',
      title: '正在检查本地 KataGo 服务',
      detail: '确认引擎就绪后即可继续落子，当前可浏览已保存盘面。',
    };
  }

  if (ai.engineStatus.value === 'initializing') {
    return {
      tone: 'warning',
      title: 'KataGo 初始化中',
      detail: ai.errorInfo.value?.message ?? '引擎正在加载模型，可先浏览盘面，稍候点击重新检查。',
    };
  }

  if (ai.engineStatus.value === 'unavailable') {
    return {
      tone: 'error',
      title: 'KataGo 引擎不可用',
      detail:
        ai.errorInfo.value?.message ??
        '当前无法连接本地 KataGo 引擎；已保存棋局仍可浏览。',
    };
  }

  if (!ai.isCurrentLevelAvailable.value) {
    return {
      tone: 'warning',
      title: `当前「${currentLevelOption.value.label}」档位不可用`,
      detail:
        ai.errorInfo.value?.message ??
        '拟人模型当前未就绪，已保留盘面供浏览；可重新检查服务，或另开「挑战」新局。',
    };
  }

  if (ai.isSaving.value) {
    return {
      tone: 'thinking',
      title: '正在保存进度…',
      detail: '保存确认后自动继续当前回合。',
    };
  }

  if (ai.isAiThinking.value) {
    return {
      tone: 'thinking',
      title: 'KataGo 思考中…',
      detail: '玩家着手已保存；等待应手期间棋盘已锁定，可悔棋或切换其他棋局。',
    };
  }

  if (ai.aiTurnStatus.value === 'error') {
    return {
      tone: 'error',
      title: '应手获取失败 · 可重试',
      detail: ai.errorInfo.value?.message ?? '你的着手已保存，可重试获取 KataGo 应手或悔棋。',
    };
  }

  if (ai.isPlayerTurn.value) {
    const sideText = ai.playerColor.value === 'black' ? '黑' : '白';
    return {
      tone: 'ready',
      title: `轮到你（执${sideText}）`,
      detail:
        ai.actionCount.value === 0
          ? '请选择落点。'
          : `最近一步：${actionLabel(ai.lastAction.value)}`,
    };
  }

  return {
    tone: 'thinking',
    title: '等待 KataGo 应手',
    detail: '即将请求本地引擎计算下一手。',
  };
});

const saveBadge = computed<Readonly<{ tone: 'ok' | 'busy' | 'error'; text: string }>>(() => {
  if (!hasActiveGame.value) {
    return { tone: 'ok', text: '未打开棋局' };
  }
  if (ai.isConflict.value) {
    return { tone: 'error', text: '修订冲突 · 需重载' };
  }
  if (ai.saveStatus.value === 'error') {
    return { tone: 'error', text: '保存失败 · 未入库' };
  }
  if (ai.isSaving.value) {
    return { tone: 'busy', text: '保存中…' };
  }
  if (ai.hasUnsavedChanges.value) {
    return { tone: 'busy', text: '待保存' };
  }
  return { tone: 'ok', text: `已保存 · rev ${ai.gameRevision.value ?? 0}` };
});

const boardHint = computed(() => {
  if (!hasActiveGame.value) {
    return '尚未打开棋局：新开一局，或从顶栏「棋局库」选择一盘。';
  }
  if (ai.isConflict.value) {
    return '这盘棋已在其他标签页更新，请点击「重新载入」同步最新进度。';
  }
  if (ai.saveStatus.value === 'error') {
    return '当前盘面尚未保存成功，请点击「重试保存」或「重新载入」。';
  }
  if (markDead.value) {
    return '数子阶段：点击棋子按整块标记或取消死子，完成后在右侧确认计分。';
  }
  if (ai.phase.value === 'confirmed' || ai.phase.value === 'resigned') {
    return '本局已结束。可打开棋局库查看其他对局。';
  }
  if (ai.engineStatus.value !== 'ready') {
    return '本地 KataGo 服务尚未就绪，当前可查看盘面，暂不可落子。';
  }
  if (!ai.isCurrentLevelAvailable.value) {
    return `当前「${currentLevelOption.value.label}」档位不可用，可查看盘面；请重新检查服务或另开「挑战」新局。`;
  }
  if (ai.isSaving.value) {
    return '正在保存当前着手，请稍候…';
  }
  if (ai.isAiThinking.value) {
    return 'KataGo 思考中，棋盘已锁定；右键或点「悔棋」可取消本次计算并退回上一决策点。';
  }
  if (ai.aiTurnStatus.value === 'error') {
    return 'KataGo 应手中断：当前盘面已保存，请点击「重试应手」或「悔棋」。';
  }
  return '左键落子，右键悔棋。进入数子后可标记死子并确认。';
});

const boardAriaHint = computed(() => {
  if (!hasActiveGame.value) {
    return '尚未打开人机棋局，请新开一局或从顶栏棋局库选择一盘。';
  }
  if (markDead.value) {
    return '人机对局数子阶段：用方向键移动焦点，Enter 或空格切换整块死子。';
  }
  if (ai.isBoardLocked.value) {
    return '人机对局当前棋盘已锁定，等待保存、KataGo 应手或引擎就绪。';
  }
  return '人机对局：用方向键移动焦点，Enter 或空格落子，右键悔棋到上一玩家决策点。';
});

const playerSideLabel = computed(() => (ai.playerColor.value === 'black' ? '黑' : '白'));
const recentActionText = computed(() => actionLabel(ai.lastAction.value));

function onBoardPlace(index: number): void {
  if (markDead.value) {
    return;
  }
  const outcome = ai.place(index);
  if (!outcome.ok) {
    if (outcome.reason === 'no-game') {
      setNotice('请先在右侧点击「新开一局」或从「我的棋局」打开一盘棋。', 'error');
      return;
    }
    if (outcome.reason === 'conflict') {
      setNotice('这盘棋已在其他标签页更新，请先点击「重新载入」。', 'error');
      return;
    }
    if (outcome.reason === 'save-blocked') {
      setNotice('上一步尚未确认保存，请等待保存完成或点击「重试保存」。', 'error');
      return;
    }
    if (outcome.reason === 'locked') {
      setNotice('KataGo 正在思考或当前未轮到你，棋盘已锁定。', 'error');
      return;
    }
    if (outcome.reason === 'engine-unavailable') {
      setNotice('本地 KataGo 服务未就绪，暂时无法落子。', 'error');
      return;
    }
    if (outcome.reason === 'level-unavailable') {
      setNotice(
        `当前「${currentLevelOption.value.label}」档位依赖的拟人模型未就绪，请重新检查服务或另开「挑战」新局。`,
        'error',
      );
      return;
    }
    if (outcome.reason === 'resigned') {
      setNotice('本局已认输结束，可浏览盘面或另开新局。', 'error');
      return;
    }
    setNotice(failureMessage(outcome.reason, index), 'error');
    return;
  }
  confirmingResign.value = false;
  clearNotice();
}

function onPass(): void {
  const outcome = ai.pass();
  if (!outcome.ok) {
    if (outcome.reason === 'no-game') {
      setNotice('请先新建或打开一盘棋。', 'error');
      return;
    }
    if (outcome.reason === 'conflict') {
      setNotice('这盘棋已在其他标签页更新，请先点击「重新载入」。', 'error');
      return;
    }
    if (outcome.reason === 'save-blocked') {
      setNotice('当前保存未完成，暂不可停一手。', 'error');
      return;
    }
    if (outcome.reason === 'locked') {
      setNotice('当前轮到 KataGo，暂不可停一手。', 'error');
      return;
    }
    if (outcome.reason === 'engine-unavailable') {
      setNotice('本地 KataGo 服务未就绪，暂不可停一手。', 'error');
      return;
    }
    if (outcome.reason === 'level-unavailable') {
      setNotice(
        `当前「${currentLevelOption.value.label}」档位依赖的拟人模型未就绪，暂不可停一手。`,
        'error',
      );
      return;
    }
    if (outcome.reason === 'resigned') {
      setNotice('本局已认输结束。', 'error');
      return;
    }
    setNotice(failureMessage(outcome.reason), 'error');
    return;
  }
  confirmingResign.value = false;
  if (ai.phase.value !== 'finished') clearNotice();
}

function onUndo(): void {
  if (!ai.canUndo.value) {
    if (hasActiveGame.value && ai.actionCount.value <= 1) {
      setNotice('暂无可撤销的玩家着手。', 'info');
    }
    return;
  }
  ai.undo();
  confirmingResign.value = false;
  clearNotice();
}

function onToggleDead(index: number): void {
  if (!markDead.value) {
    return;
  }
  const color = ai.board.value[index] ?? null;
  if (color === null) {
    setNotice(`${formatCoordinate(index)} 是空点，只能标记棋子。`, 'error');
    return;
  }
  if (!ai.toggleDead(index)) {
    setNotice('当前不能标记死子。', 'error');
    return;
  }
  clearNotice();
}

function onConfirmScore(): void {
  if (!ai.confirmScoring()) {
    setNotice('当前不能确认计分。', 'error');
    return;
  }
  clearNotice();
}

function onReopenScore(): void {
  if (!ai.reopenScoring()) {
    return;
  }
  clearNotice();
}

function requestResign(): void {
  if (!ai.canResign.value) {
    return;
  }
  confirmingResign.value = true;
  void nextTick(() => confirmResignRef.value?.focus());
}

function cancelResign(): void {
  confirmingResign.value = false;
}

function confirmResign(): void {
  confirmingResign.value = false;
  if (ai.resign()) {
    clearNotice();
  }
}

function onSelectNewGameLevel(nextLevel: AiLevel): void {
  if (isLevelOptionDisabled(nextLevel)) {
    return;
  }
  newGameLevel.value = nextLevel;
  newGameLevelExplicit = true;
}

async function onCreateNewGame(): Promise<void> {
  if (!canCreateNewGame.value) {
    return;
  }
  confirmingResign.value = false;
  clearNotice();
  const created = await ai.createNewGame({
    playerColor: newGameColor.value,
    level: newGameLevel.value,
    setup: { handicap: newGameHandicap.value, komi: newGameKomi.value },
  });
  if (created !== null) {
    newGameSettingsOpen.value = false;
    setNotice(`已新建棋局「${created.title}」，原有棋局不受影响。`, 'info');
    void nextTick(() => boardRef.value?.focusBoard());
  }
}

async function onOpenGame(id: string): Promise<void> {
  if (id === ai.activeGameId.value) {
    return;
  }
  confirmingResign.value = false;
  libraryOpenError.value = '';
  clearNotice();
  loadingGameId.value = id;
  try {
    const opened = await ai.openGame(id);
    if (opened !== null) {
      newGameSettingsOpen.value = false;
      closeLibraryDialog();
      void nextTick(() => boardRef.value?.focusBoard());
    } else if (libraryDialogOpen.value && loadingGameId.value === id) {
      libraryOpenError.value = ai.saveError.value?.message ?? '未能打开该棋局，请重试。';
    }
  } finally {
    if (loadingGameId.value === id) {
      loadingGameId.value = null;
    }
  }
}

async function onContinueRecent(): Promise<void> {
  const target = recentActiveGame.value;
  if (target === null) {
    return;
  }
  await onOpenGame(target.id);
}

async function onReloadGame(): Promise<void> {
  confirmingResign.value = false;
  clearNotice();
  const reloaded = await ai.reloadGame();
  if (reloaded !== null) {
    setNotice(`已重新载入最新进度（rev ${reloaded.revision}）。`, 'info');
  }
}

async function onRetrySave(): Promise<void> {
  clearNotice();
  const ok = await ai.retrySave();
  if (ok) {
    setNotice('棋局进度已重新保存成功。', 'info');
  }
}

async function onLibraryRename(record: GameRecord, nextTitle: string): Promise<void> {
  const updated = await library.renameGame(record, nextTitle);
  if (updated !== null) {
    ai.syncExternalRecord(updated);
  }
}

async function onLibraryToggleArchive(record: GameRecord, archived: boolean): Promise<void> {
  const updated = await library.setArchived(record, archived);
  if (updated !== null) {
    ai.syncExternalRecord(updated);
  }
}

function onLibraryFilterChange(next: GameFilter): void {
  void library.setFilter(next);
}

function onLibraryPageChange(nextPage: number): void {
  void library.goToPage(nextPage);
}

function onLibraryRefresh(): void {
  void library.refresh();
}

function onRetryMove(): void {
  clearNotice();
  void ai.retryMove();
}

function onRetryHealth(): void {
  clearNotice();
  void ai.checkHealth();
}

function onExit(): void {
  ai.cancelPending();
  library.cancelPending();
  emit('exit');
}

watch(
  () => [ai.engineStatus.value, ai.humanReady.value] as const,
  ([engineStatus, humanReady]) => {
    if (engineStatus !== 'ready') {
      return;
    }
    if (!newGameLevelExplicit || !isAiLevelAvailable(newGameLevel.value, humanReady)) {
      newGameLevel.value = defaultAiLevel(humanReady);
    }
  },
);

watch(
  () => ai.phase.value,
  (nextPhase, prevPhase) => {
    if (nextPhase === 'finished' && prevPhase === 'playing') {
      setNotice('已进入数子，请标记死子并确认比分。', 'info');
    }
  },
);
</script>

<template>
  <div class="ai-shell">
    <!-- 独立人机顶栏：返回原工作区 + 本机多局存档状态 -->
    <header class="ai-topbar">
      <div class="ai-topbar__left">
        <button
          ref="backBtnRef"
          type="button"
          class="back-btn"
          :title="backTitle"
          @click="onExit"
        >
          <span class="back-btn__arrow">←</span>
          <span class="back-btn__label">{{ backLabel }}</span>
          <span class="back-btn__shortcut">Esc</span>
        </button>

        <div class="ai-topbar__title-wrap">
          <h1 class="ai-topbar__title">人机对局</h1>
          <span class="ai-topbar__sub">19 路 · KataGo 本地引擎</span>
        </div>
      </div>

      <div class="ai-topbar__right">
        <!-- 棋局库按钮：打开 dialog 管理所有棋局 -->
        <button
          ref="libraryBtnRef"
          type="button"
          class="library-btn"
          aria-haspopup="dialog"
          @click="openLibraryDialog"
        >
          <svg class="library-btn__icon" viewBox="0 0 18 18" aria-hidden="true">
            <path
              d="M3 3h4v2H3zM3 6h4v2H3zM3 9h4v2H3z"
              fill="currentColor"
            />
            <path
              d="M9 3h6v2H9zM9 6h6v2H9zM9 9h6v2H9zM9 12h6v2H9z"
              fill="currentColor"
              opacity="0.5"
            />
          </svg>
          <span>棋局库</span>
        </button>

        <!-- 从主工作区进入时额外给一个直达主界面入口；棋局已落库，回主界面后可继续上局 -->
        <button
          v-if="returnTarget === 'workspace'"
          type="button"
          class="home-btn"
          title="返回主界面（当前棋局已存入本机棋局库，可继续上局）"
          @click="emit('home')"
        >
          <svg class="home-btn__icon" viewBox="0 0 18 18" aria-hidden="true">
            <path
              d="M3 8.5 9 3.3l6 5.2"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <path
              d="M4.8 7.9v6.8h8.4V7.9"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span>主界面</span>
        </button>

        <span class="save-pill" :class="`save-pill--${saveBadge.tone}`" role="status">
          <span class="save-pill__dot" aria-hidden="true"></span>
          {{ saveBadge.text }}
        </span>
      </div>
    </header>

    <main class="ai-workspace">
      <!-- 左侧棋盘主舞台：快捷操控条 + 冲突/保存失败提示 + GoBoard -->
      <section id="board-region" class="ai-stage" aria-labelledby="ai-board-heading">
        <h2 id="ai-board-heading" class="visually-hidden">人机对局棋盘区域</h2>

        <div class="ai-dock" role="toolbar" aria-label="人机对局快捷操作">
          <div class="ai-dock__group">
            <div class="turn-pill" :class="`turn-pill--${statusBanner.tone}`">
              <span
                v-if="statusBanner.tone === 'thinking'"
                class="spinner"
                aria-hidden="true"
              ></span>
              <span
                v-else-if="hasActiveGame && ai.phase.value === 'playing' && ai.engineStatus.value === 'ready'"
                class="stone-dot"
                :class="`stone-dot--${ai.nextColor.value}`"
                aria-hidden="true"
              ></span>
              <span class="turn-pill__label">{{ statusBanner.title }}</span>
              <span v-if="hasActiveGame" class="turn-pill__count">{{ ai.actionCount.value }}手</span>
            </div>

            <button
              type="button"
              class="dock-btn"
              :disabled="!ai.canUndo.value"
              title="悔棋退回到你上一手落子之前（AI 思考时将先取消本次计算）"
              @click="onUndo"
            >
              悔棋
            </button>

            <button
              type="button"
              class="dock-btn dock-btn--pass"
              :disabled="!ai.canPass.value"
              title="停一手（双方连续停着后进入手动标死数子）"
              @click="onPass"
            >
              停一手
            </button>

            <button
              v-if="ai.isConflict.value"
              type="button"
              class="dock-btn dock-btn--accent"
              @click="onReloadGame"
            >
              重新载入
            </button>

            <button
              v-else-if="ai.canRetrySave.value"
              type="button"
              class="dock-btn dock-btn--accent"
              @click="onRetrySave"
            >
              重试保存
            </button>

            <button
              v-else-if="ai.canRetryMove.value"
              type="button"
              class="dock-btn dock-btn--accent"
              @click="onRetryMove"
            >
              重试应手
            </button>

            <button
              v-else-if="ai.canRetryHealth.value"
              type="button"
              class="dock-btn dock-btn--accent"
              @click="onRetryHealth"
            >
              重新检查引擎
            </button>
          </div>

          <div class="ai-dock__group">
            <div class="seg" role="group" aria-label="势力视图">
              <button
                v-for="option in DISPLAY_OPTIONS"
                :key="option.value"
                type="button"
                class="seg__btn"
                :class="{ 'seg__btn--active': displayMode === option.value }"
                :aria-pressed="displayMode === option.value"
                @click="displayMode = option.value"
              >
                {{ option.label }}
              </button>
            </div>

            <button
              type="button"
              class="dock-btn"
              :class="{ 'dock-btn--active': showNumbers }"
              role="switch"
              :aria-checked="showNumbers"
              @click="showNumbers = !showNumbers"
            >
              手数
            </button>
          </div>
        </div>

        <!-- 存档冲突 / 保存失败显式告警条 -->
        <div
          v-if="ai.saveError.value"
          class="save-alert"
          :class="{ 'save-alert--conflict': ai.isConflict.value }"
          role="alert"
        >
          <p class="save-alert__text">{{ ai.saveError.value.message }}</p>
          <div class="save-alert__actions">
            <button
              v-if="ai.canRetrySave.value"
              type="button"
              class="dock-btn dock-btn--accent"
              @click="onRetrySave"
            >
              重试保存
            </button>
            <button
              v-if="ai.canReloadGame.value"
              type="button"
              class="dock-btn"
              @click="onReloadGame"
            >
              重新载入
            </button>
          </div>
        </div>

        <!-- 提示槽：固定高度，不推棋盘 -->
        <div class="ai-notice-slot">
          <StatusNotice :text="notice" :tone="noticeTone" @dismiss="clearNotice" />
        </div>

        <div class="ai-stage__board">
          <GoBoard
            ref="boardRef"
            :board="ai.board.value"
            :influence="influence"
            :move-delta="moveDelta"
            :display-mode="displayMode"
            :last-move="ai.lastMove.value"
            :next-color="ai.playerColor.value"
            :fit-height="props.fitHeight"
            :numbers="ai.numbers.value"
            :show-numbers="showNumbers"
            :dead="ai.dead.value"
            :mark-dead="markDead"
            :read-only="boardReadOnly"
            :stone-style="props.stoneStyle"
            :hint="boardHint"
            :aria-hint="boardAriaHint"
            :suggestion="suggestedPoint"
            @place="onBoardPlace"
            @undo="onUndo"
            @toggle-dead="onToggleDead"
          />
        </div>
      </section>

      <!-- 跨局管理在棋局库中，侧栏仅保留当前任务。 -->
      <aside class="ai-inspector" aria-label="当前对局控制">
        <!-- 1. 当前对局状态与操作 -->
        <section class="card" aria-labelledby="ai-status-heading">
          <div class="card__head">
            <h2 id="ai-status-heading" class="card__title">
              {{ hasActiveGame ? '当前棋局' : '开始或继续对局' }}
            </h2>
            <span v-if="hasActiveGame" class="card__badge">
              {{ currentLevelOption.label }} · 你执{{ playerSideLabel }}
            </span>
          </div>

          <div v-if="hasActiveGame" class="active-title-bar">
            <strong class="active-title-bar__name" :title="ai.gameTitle.value">{{ ai.gameTitle.value }}</strong>
          </div>

          <div
            class="status-box"
            :class="`status-box--${statusBanner.tone}`"
            role="status"
            aria-live="polite"
          >
            <div class="status-box__head">
              <span
                v-if="statusBanner.tone === 'thinking'"
                class="spinner"
                aria-hidden="true"
              ></span>
              <strong class="status-box__title">{{ statusBanner.title }}</strong>
            </div>
            <p class="status-box__detail">{{ statusBanner.detail }}</p>
            <div
              v-if="
                ai.isConflict.value ||
                ai.canRetrySave.value ||
                ai.canRetryMove.value ||
                ai.canRetryHealth.value
              "
              class="status-box__actions"
            >
              <button
                v-if="ai.canRetrySave.value"
                type="button"
                class="btn btn--accent"
                @click="onRetrySave"
              >
                重试保存
              </button>
              <button
                v-if="ai.canReloadGame.value && (ai.isConflict.value || ai.saveStatus.value === 'error')"
                type="button"
                class="btn"
                @click="onReloadGame"
              >
                重新载入
              </button>
              <button
                v-if="ai.canRetryMove.value"
                type="button"
                class="btn btn--accent"
                @click="onRetryMove"
              >
                重试获取应手
              </button>
              <button
                v-if="ai.canRetryHealth.value"
                type="button"
                class="btn btn--accent"
                @click="onRetryHealth"
              >
                重新检查服务
              </button>
            </div>
          </div>

          <!-- 未打开棋局且存在最近未完局时，提供一键「继续上局」 -->
          <button
            v-if="canContinueRecent && recentActiveGame"
            type="button"
            class="continue-cta"
            @click="onContinueRecent"
          >
            <span class="continue-cta__label">继续上局 · {{ recentActiveGame.title }}</span>
            <span class="continue-cta__meta">
              {{ gamePlayerSideLabel(recentActiveGame) }} · {{ gameLevelLabel(recentActiveGame) }} ·
              {{ gameMoveCountLabel(recentActiveGame) }} · {{ gameStatusLabel(recentActiveGame) }} ·
              {{ formatGameTime(recentActiveGame.updatedAt) }}
            </span>
          </button>

          <!-- 当前局操作与读数（仅打开棋局时展示） -->
          <template v-if="hasActiveGame">
            <div class="action-grid">
              <button
                type="button"
                class="btn btn--pass"
                :disabled="!ai.canPass.value"
                @click="onPass"
              >
                停一手
              </button>
              <button
                type="button"
                class="btn"
                :disabled="!ai.canUndo.value"
                @click="onUndo"
              >
                悔棋
              </button>
              <button
                type="button"
                class="btn btn--danger"
                :disabled="!ai.canResign.value"
                @click="requestResign"
              >
                认输
              </button>
              <button
                type="button"
                class="btn"
                :disabled="!ai.canReloadGame.value"
                @click="onReloadGame"
              >
                重新载入
              </button>
            </div>

            <div v-if="confirmingResign" class="confirm">
              <p class="confirm__text" role="alert">
                确认中盘认输？本局将标记为已结束并保留在棋局库中，无法悔棋恢复。
              </p>
              <div class="confirm__actions">
                <button
                  ref="confirmResignRef"
                  type="button"
                  class="btn btn--danger-solid"
                  @click="confirmResign"
                >
                  确认认输
                </button>
                <button type="button" class="btn" @click="cancelResign">取消</button>
              </div>
            </div>

            <dl class="metrics">
              <div class="metrics__item">
                <dt class="metrics__label">本局设置</dt>
                <dd class="metrics__value">
                  {{ ai.setup.value.handicap === 0 ? '无让子' : `黑让 ${ai.setup.value.handicap} 子` }} · 白贴 {{ ai.setup.value.komi }}
                </dd>
              </div>
              <div class="metrics__item">
                <dt class="metrics__label">最近一步</dt>
                <dd class="metrics__value">{{ recentActionText }}</dd>
              </div>
              <div class="metrics__item">
                <dt class="metrics__label">提子 黑/白</dt>
                <dd class="metrics__value">
                  {{ ai.captures.value.black }} / {{ ai.captures.value.white }}
                </dd>
              </div>
              <div class="metrics__item">
                <dt class="metrics__label">连续停着</dt>
                <dd
                  class="metrics__value"
                  :class="{ 'metrics__value--warn': ai.consecutivePasses.value > 0 }"
                >
                  {{ ai.consecutivePasses.value }} / 2
                </dd>
              </div>
            </dl>
          </template>
        </section>

        <!-- 指导棋：按需问一手参考，不落子、不停着、不存档 -->
        <SuggestionPanel
          v-if="hasActiveGame"
          ref="suggestionRef"
          :moves="ai.moves.value"
          :context="ai.moveContext.value"
          :game-id="ai.activeGameId.value"
          :phase="ai.phase.value"
          :is-player-turn="ai.isPlayerTurn.value"
          :board-locked="ai.isBoardLocked.value"
          :engine-status="ai.engineStatus.value"
          @suggested-move="onSuggestedMove"
        />

        <!-- 2. 新开一局（无活动棋局时直接展示，有活动棋局时点击触发） -->
        <button v-if="hasActiveGame" class="btn" type="button" :aria-expanded="newGameSettingsOpen" @click="newGameSettingsOpen = !newGameSettingsOpen">
          {{ newGameSettingsOpen ? '收起开局设置' : '新开一局' }}
        </button>
        <section v-if="!hasActiveGame || newGameSettingsOpen" class="card" aria-labelledby="ai-new-game-heading">
          <div class="card__head">
            <h2 id="ai-new-game-heading" class="card__title">新开一局</h2>
            <span class="card__sub-note">独立存档 · 不覆盖旧局</span>
          </div>

          <div class="field">
            <span id="ai-color-label" class="field__label">执子选择</span>
            <div class="seg seg--full" role="group" aria-labelledby="ai-color-label">
              <button
                v-for="option in COLOR_OPTIONS"
                :key="option.value"
                type="button"
                class="seg__btn"
                :class="{ 'seg__btn--active': newGameColor === option.value }"
                :aria-pressed="newGameColor === option.value"
                @click="newGameColor = option.value"
              >
                <span
                  class="stone-dot"
                  :class="`stone-dot--${option.value}`"
                  aria-hidden="true"
                ></span>
                {{ option.label }}
              </button>
            </div>
          </div>

          <div class="field">
            <label for="ai-handicap-select" class="field__label">让子</label>
            <select id="ai-handicap-select" v-model="newGameHandicap" class="btn setup-select">
              <option v-for="n in HANDICAP_OPTIONS" :key="n" :value="n">
                {{ n === 0 ? '无让子（黑先）' : `黑方预置 ${n} 子（白先）` }}
              </option>
            </select>
          </div>
          <div class="field">
            <label for="ai-komi-select" class="field__label">白方贴目（点）</label>
            <select id="ai-komi-select" v-model="newGameKomi" class="btn setup-select">
              <option v-for="n in KOMI_OPTIONS" :key="n" :value="n">{{ n }}</option>
            </select>
            <p class="field__desc">数子与引擎使用同一贴目，不另加让子补偿。</p>
          </div>

          <div class="field">
            <span id="ai-level-label" class="field__label">棋力档位</span>
            <div class="level-grid" role="group" aria-labelledby="ai-level-label">
              <button
                v-for="option in AI_LEVEL_OPTIONS"
                :key="option.value"
                type="button"
                class="level-btn"
                :class="{ 'level-btn--active': newGameLevel === option.value }"
                :aria-pressed="newGameLevel === option.value"
                :disabled="isLevelOptionDisabled(option.value)"
                :title="
                  isLevelOptionDisabled(option.value)
                    ? `${option.label}（当前不可用：未就绪拟人模型）`
                    : `${option.label}：${option.description}`
                "
                @click="onSelectNewGameLevel(option.value)"
              >
                <span class="level-btn__name">{{ option.label }}</span>
                <span v-if="isLevelOptionDisabled(option.value)" class="level-btn__state">
                  不可用
                </span>
              </button>
            </div>
            <p class="field__desc">{{ newGameLevelOption.description }}</p>
            <p v-if="showHumanUnavailableHint" class="field__hint" role="status">
              拟人模型未就绪，当前仅「挑战」可用；入门、练习、进阶暂不可用。
            </p>
          </div>

          <button
            type="button"
            class="btn btn--accent"
            :disabled="!canCreateNewGame"
            @click="onCreateNewGame"
          >
            {{ ai.isCreatingGame.value ? '正在创建新局…' : '新开一局' }}
          </button>
        </section>

        <!-- 3. 中国数子面板（已打开棋局且非认输时展示） -->
        <section
          v-if="hasActiveGame && ai.phase.value !== 'resigned'"
          class="card"
          aria-labelledby="ai-score-heading"
        >
          <h2 id="ai-score-heading" class="visually-hidden">中国数子</h2>
          <AreaScorePanel
            :phase="ai.rulePhase.value"
            :score="ai.score.value"
            :estimate="ai.estimate.value"
            :dead-count="ai.deadCount.value"
            :captures="ai.captures.value"
            @confirm="onConfirmScore"
            @reopen="onReopenScore"
          />
        </section>

        <!-- 5. 势力示意面板（与 AI 无关的本地几何示意） -->
        <section class="card" aria-labelledby="ai-balance-heading">
          <h2 id="ai-balance-heading" class="visually-hidden">双方势力示意</h2>
          <ForceBalancePanel
            :summary="forceSummary"
            :layer-hidden="displayMode === 'hidden'"
            :changed-points="changedPointsCount"
          />
        </section>

        <p class="ai-footnote">
          本地同源 SQLite 多局存档 · 仅恢复当前打开的对局 · 势力层仅为几何示意
        </p>
      </aside>
    </main>

    <!-- 棋局库 dialog：筛选、分页、改名、归档等全部功能 -->
    <GameLibraryDialog
      :is-open="libraryDialogOpen"
      :filter="library.filter.value"
      :games="library.games.value"
      :total="library.total.value"
      :page="library.page.value"
      :page-count="library.pageCount.value"
      :can-prev-page="library.canPrevPage.value"
      :can-next-page="library.canNextPage.value"
      :status="library.status.value"
      :error="library.error.value"
      :active-game-id="ai.activeGameId.value"
      :mutating-game-id="library.mutatingGameId.value"
      :loading-game-id="loadingGameId"
      :load-error="libraryOpenError"
      :trigger-ref="libraryBtnRef"
      @close="closeLibraryDialog"
      @change-filter="onLibraryFilterChange"
      @change-page="onLibraryPageChange"
      @refresh="onLibraryRefresh"
      @open="onOpenGame"
      @rename="onLibraryRename"
      @toggle-archive="onLibraryToggleArchive"
    />
  </div>
</template>

<style scoped>
.ai-shell {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  height: 100%;
}

.ai-topbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 16px;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.ai-topbar__left {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}

.ai-topbar__right {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
}

.back-btn {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  min-height: 40px;
  padding: 8px 12px;
  border: 2px solid var(--color-accent);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard),
    box-shadow var(--duration-fast) var(--ease-standard);
}

.back-btn:hover {
  border-color: var(--color-accent-strong);
  background: rgb(224 166 75 / 20%);
  color: var(--color-text);
  box-shadow: 0 2px 8px rgb(0 0 0 / 12%);
}

.back-btn:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.back-btn__arrow {
  flex: none;
  font-size: 15px;
  font-weight: 700;
  line-height: 1;
}

.back-btn__label {
  min-width: 0;
  flex: 1;
}

.back-btn__shortcut {
  flex: none;
  min-width: 32px;
  padding: 2px 6px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-xs);
  background: rgb(255 255 255 / 20%);
  color: var(--color-accent-strong);
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
  text-align: center;
}

.library-btn,
.home-btn {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  min-height: 36px;
  padding: 6px 11px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 12.5px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.library-btn:hover,
.home-btn:hover {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.library-btn__icon,
.home-btn__icon {
  width: 16px;
  height: 16px;
  flex: none;
}

.ai-topbar__title-wrap {
  display: flex;
  gap: 8px;
  align-items: baseline;
}

.ai-topbar__title {
  color: var(--color-text);
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.ai-topbar__sub {
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 550;
}

.save-pill {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 5px 10px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-pill);
  background: var(--color-surface-inset);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.save-pill--ok {
  border-color: var(--color-info-border);
  background: var(--color-info-soft);
  color: var(--color-info-text);
}

.save-pill--busy {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.save-pill--error {
  border-color: var(--color-danger-border);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
}

.save-pill__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}

.ai-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 376px;
  gap: 18px;
  align-items: start;
  flex: 1 1 0;
  min-height: 0;
}

.ai-stage {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.ai-stage__board {
  min-width: 0;
}

.ai-dock {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.ai-dock__group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.turn-pill {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  min-height: 34px;
  padding: 4px 10px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.turn-pill--thinking {
  border-color: var(--color-info-border);
  background: var(--color-info-soft);
}

.turn-pill--thinking .turn-pill__label {
  color: var(--color-info-text);
}

.turn-pill--warning {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
}

.turn-pill--error {
  border-color: var(--color-danger-border);
  background: var(--color-danger-soft);
}

.turn-pill--error .turn-pill__label {
  color: var(--color-danger-strong);
}

.turn-pill--done {
  border-color: var(--color-border-strong);
  background: var(--color-surface-elevated);
}

.turn-pill--done .turn-pill__label {
  color: var(--color-text);
}

.turn-pill__label {
  color: var(--color-accent-strong);
  font-size: 12.5px;
  font-weight: 650;
}

.turn-pill__count {
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.spinner {
  flex: none;
  width: 13px;
  height: 13px;
  border: 2px solid rgb(158 230 220 / 28%);
  border-top-color: var(--color-info);
  border-radius: 50%;
  animation: ai-spin 0.85s linear infinite;
}

@keyframes ai-spin {
  to {
    transform: rotate(360deg);
  }
}

.dock-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  padding: 5px 11px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 12.5px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.dock-btn:hover:not(:disabled) {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-text);
}

.dock-btn:disabled {
  border-color: var(--color-border-subtle);
  background: var(--color-surface-inset);
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.55;
}

.dock-btn--active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 650;
}

.dock-btn--pass:not(:disabled) {
  border-color: var(--color-info-border);
  color: var(--color-info-text);
}

.dock-btn--pass:hover:not(:disabled) {
  border-color: var(--color-info);
  background: var(--color-info-soft);
  color: var(--color-text);
}

.dock-btn--accent {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-weight: 700;
}

.dock-btn--accent:hover:not(:disabled) {
  border-color: var(--color-accent-strong);
  background: var(--color-accent-strong);
  color: var(--color-accent-text);
}

.save-alert {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
  justify-content: space-between;
  padding: 9px 12px;
  border: 1px solid var(--color-danger-border);
  border-left: 3.5px solid var(--color-danger);
  border-radius: var(--radius-sm);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
  font-size: 12.5px;
  font-weight: 550;
}

.save-alert--conflict {
  border-color: var(--color-accent-border);
  border-left-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.save-alert__text {
  flex: 1 1 220px;
  line-height: 1.45;
}

.save-alert__actions {
  display: flex;
  gap: 6px;
}

.ai-notice-slot {
  display: grid;
  flex: none;
  height: 26px;
  min-width: 0;
}

.ai-inspector {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.card {
  display: flex;
  flex-direction: column;
  gap: 11px;
  padding: 14px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.card__head {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}

.card__title {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
  letter-spacing: 0.03em;
}

.card__sub-note {
  color: var(--color-text-faint);
  font-size: 11px;
  font-weight: 500;
}

.card__badge {
  padding: 2px 8px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface-inset);
  color: var(--color-text-secondary);
  font-size: 11.5px;
  font-weight: 600;
}

.active-title-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.active-title-bar__name {
  min-width: 0;
  color: var(--color-text);
  font-size: 13px;
  font-weight: 650;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.active-title-bar__ops {
  display: flex;
  flex: none;
  gap: 5px;
}

.active-title-bar__form {
  display: flex;
  gap: 6px;
  width: 100%;
  align-items: center;
}

.active-title-bar__input {
  flex: 1 1 0;
  min-width: 0;
  min-height: 28px;
  padding: 3px 8px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-xs);
  background: var(--color-bg-stage);
  color: var(--color-text);
  font: inherit;
  font-size: 12.5px;
}

.mini-btn {
  min-height: 26px;
  padding: 2px 8px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-xs);
  background: var(--color-surface-elevated);
  color: var(--color-text-secondary);
  font-size: 11.5px;
  font-weight: 550;
  cursor: pointer;
}

.mini-btn:hover:not(:disabled) {
  border-color: var(--color-accent-border);
  color: var(--color-text);
}

.mini-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.mini-btn--accent {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-weight: 650;
}

.continue-cta {
  display: flex;
  flex-direction: column;
  gap: 3px;
  align-items: flex-start;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard);
}

.continue-cta:hover {
  border-color: var(--color-accent);
  background: rgb(224 166 75 / 22%);
}

.continue-cta__label {
  color: var(--color-accent-strong);
  font-size: 13px;
  font-weight: 650;
}

.continue-cta__meta {
  color: var(--color-text-secondary);
  font-size: 11.5px;
  line-height: 1.4;
}

.status-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--color-accent-border);
  border-left: 3.5px solid var(--color-accent);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.status-box--thinking {
  border-color: var(--color-info-border);
  border-left-color: var(--color-info);
  background: var(--color-info-soft);
}

.status-box--error {
  border-color: var(--color-danger-border);
  border-left-color: var(--color-danger);
  background: var(--color-danger-soft);
}

.status-box--done {
  border-color: var(--color-border-strong);
  border-left-color: var(--color-text-secondary);
  background: var(--color-surface-elevated);
}

.status-box__head {
  display: flex;
  gap: 7px;
  align-items: center;
}

.status-box__title {
  color: var(--color-text);
  font-size: 13.5px;
  font-weight: 650;
}

.status-box--error .status-box__title {
  color: var(--color-danger-strong);
}

.status-box--thinking .status-box__title {
  color: var(--color-info-text);
}

.status-box__detail {
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.48;
}

.status-box__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 2px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.setup-select {
  width: 100%;
  min-height: 44px;
  text-align: start;
}

.field__label {
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 600;
}

.field__desc {
  color: var(--color-text-secondary);
  font-size: 12px;
  line-height: 1.45;
}

.field__hint {
  padding: 6px 9px;
  border: 1px solid var(--color-accent-border);
  border-radius: var(--radius-xs);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-size: 11.5px;
  line-height: 1.45;
}

.level-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.level-btn {
  display: flex;
  flex-direction: column;
  gap: 1px;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: 5px 4px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.level-btn:hover:not(:disabled):not(.level-btn--active) {
  background: var(--color-surface-elevated);
  color: var(--color-text);
}

.level-btn--active {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 650;
}

.level-btn:disabled {
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.52;
}

.level-btn__name {
  line-height: 1.25;
}

.level-btn__state {
  font-size: 10px;
  font-weight: 500;
  line-height: 1.1;
  color: var(--color-text-faint);
}

.seg {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface-inset);
}

.seg--full {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.seg__btn {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.seg__btn:hover:not(.seg__btn--active) {
  background: var(--color-surface-elevated);
  color: var(--color-text);
}

.seg__btn--active {
  border-color: var(--color-accent-border);
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
  font-weight: 650;
}

.stone-dot {
  flex: none;
  width: 12px;
  height: 12px;
  border-radius: 50%;
}

.stone-dot--black {
  background: radial-gradient(circle at 34% 30%, #5c666d 0%, #24292e 54%, #101418 100%);
  border: 1px solid #090c0f;
}

.stone-dot--white {
  background: radial-gradient(circle at 34% 30%, #ffffff 0%, #f2ece0 62%, #cfc5b4 100%);
  border: 1px solid #8c8374;
}

.action-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.btn {
  min-height: 38px;
  padding: 7px 10px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-surface-elevated);
  color: var(--color-text);
  font-size: 13px;
  font-weight: 550;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    border-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.btn:hover:not(:disabled) {
  border-color: var(--color-accent-border);
  background: var(--color-surface-hover);
  color: var(--color-accent-strong);
}

.btn:disabled {
  border-color: var(--color-border-subtle);
  background: var(--color-surface-inset);
  color: var(--color-text-faint);
  cursor: not-allowed;
  opacity: 0.55;
}

.btn--pass:not(:disabled) {
  border-color: var(--color-info-border);
  color: var(--color-info-text);
}

.btn--pass:hover:not(:disabled) {
  border-color: var(--color-info);
  background: var(--color-info-soft);
  color: var(--color-text);
}

.btn--accent {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-weight: 700;
}

.btn--accent:hover:not(:disabled) {
  border-color: var(--color-accent-strong);
  background: var(--color-accent-strong);
  color: var(--color-accent-text);
}

.btn--danger {
  border-color: var(--color-danger-border);
  color: var(--color-danger-strong);
}

.btn--danger:hover:not(:disabled) {
  border-color: var(--color-danger);
  background: var(--color-danger-soft);
  color: var(--color-danger-strong);
}

.btn--danger-solid {
  border-color: var(--color-danger-solid);
  background: var(--color-danger-solid);
  color: #fff;
  font-weight: 600;
}

.btn--danger-solid:hover:not(:disabled) {
  border-color: var(--color-danger);
  background: var(--color-danger);
  color: #fff;
}

.confirm {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 10px 12px;
  border: 1px solid var(--color-danger-border);
  border-radius: var(--radius-sm);
  background: var(--color-danger-soft);
}

.confirm__text {
  color: var(--color-danger-strong);
  font-size: 12.5px;
  font-weight: 550;
  line-height: 1.45;
}

.confirm__actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.metrics {
  display: grid;
  grid-template-columns: 1.3fr 1fr 0.9fr;
  gap: 6px;
}

.metrics__item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-xs);
  background: var(--color-surface-inset);
}

.metrics__label {
  color: var(--color-text-faint);
  font-size: 11px;
}

.metrics__value {
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.metrics__value--warn {
  color: var(--color-accent-strong);
}

.ai-footnote {
  padding: 2px 4px;
  color: var(--color-text-faint);
  font-size: 11.5px;
  line-height: 1.5;
  text-align: center;
}

@media (max-width: 960px) {
  .ai-workspace {
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
}

@media (max-width: 720px) {
  .ai-topbar {
    gap: 8px 12px;
    padding: 9px 12px;
  }

  .back-btn {
    min-height: 44px;
    padding: 8px 12px;
  }
}

@media (max-width: 560px) {
  .ai-dock {
    padding: 8px;
    gap: 8px;
  }

  .ai-dock__group {
    width: 100%;
    justify-content: space-between;
  }

  .dock-btn,
  .seg__btn,
  .level-btn {
    min-height: 40px;
  }
}

@media (min-width: 961px) and (max-height: 619px) {
  .ai-workspace {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (min-width: 961px) and (min-height: 620px) {
  .ai-workspace {
    grid-template-columns: minmax(0, 1fr) minmax(356px, 404px);
    grid-template-rows: minmax(0, 1fr);
    align-items: stretch;
  }

  .ai-stage {
    min-height: 0;
  }

  .ai-stage__board {
    display: grid;
    grid-template-rows: minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
    flex: 1 1 0;
    min-height: 0;
  }

  .ai-stage__board > :first-child {
    grid-row: 1;
    grid-column: 1;
    min-width: 0;
    min-height: 0;
  }

  .ai-inspector {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-right: 4px;
    scrollbar-width: thin;
    scrollbar-color: var(--color-border-strong) transparent;
  }
}
</style>
