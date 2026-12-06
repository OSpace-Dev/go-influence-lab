import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AiGameSetup } from '../src/domain/aiGameRules';
import { createRulePosition, type RulePosition } from '../src/domain/rules';
import { ServiceError } from './errors';
import { isHumanLevel, makeQuery, object, selectHumanMove, selectMove, VISITS,
  type HumanLevel, type Level, type Move } from './protocol';

const MAX_LINE_BYTES = 256 * 1024;
type Timer = ReturnType<typeof setTimeout>;
type Job = {
  id: string;
  position: RulePosition;
  humanLevel: HumanLevel | undefined;
  rng: (() => number) | undefined;
  draining: boolean;
  timer: Timer;
  detach: () => void;
  resolve: (move: Move) => void;
  reject: (error: Error) => void;
};
type Generation = {
  child: ChildProcessWithoutNullStreams;
  closed: Promise<void>;
  stopChild: () => void;
  retiring: boolean;
  readySince: number | undefined;
  job: Job | undefined;
};

export type EngineOptions = {
  executable: string;
  args: readonly string[];
  env?: NodeJS.ProcessEnv;
  startupMs?: number;
  moveMs?: number;
  drainMs?: number;
  retryBaseMs?: number;
  rng?: () => number;
  log?: (event: string, detail?: string) => void;
};

// One generation, one slot. Disconnecting settles the HTTP caller immediately, but
// only a final analysis reply (or the child closing) releases the engine slot.
export class AnalysisEngine {
  private generation: Generation | undefined;
  private restart: Timer | undefined;
  private failures = 0;
  private stopped = false;
  private humanModel: string | undefined;

  constructor(private readonly options: EngineOptions) {}

  get ready(): boolean {
    return !!this.generation && !this.generation.retiring && this.generation.readySince !== undefined;
  }

  get humanReady(): boolean {
    return this.ready && this.humanModel !== undefined;
  }

  // Main passes the optional model only after its checksum has been verified.
  start(humanModel?: string): void {
    if (this.stopped || this.generation || this.restart) return;
    this.humanModel = humanModel;
    this.launch();
  }

  private launch(): void {
    const humanModel = this.humanModel;
    const args = humanModel === undefined ? this.options.args : [...this.options.args, '-human-model', humanModel];
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(this.options.executable, args, {
        shell: false, stdio: 'pipe', windowsHide: true, env: this.options.env,
      });
    } catch {
      this.options.log?.('KataGo spawn failed');
      this.disableFailedHumanModel();
      this.scheduleRestart();
      return;
    }
    let notifyClosed!: () => void;
    const closed = new Promise<void>((resolve) => { notifyClosed = resolve; });
    let killTimer: Timer | undefined;
    const gen: Generation = {
      child, closed, retiring: false, readySince: undefined, job: undefined,
      stopChild: () => {
        // child.killed only means a signal was sent, not that it exited.
        if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
        killTimer = setTimeout(() => child.kill('SIGKILL'), 750);
        child.kill('SIGTERM');
      },
    };
    this.generation = gen;
    child.once('close', () => {
      clearTimeout(killTimer);
      this.invalidate(gen);
      this.generation = undefined;
      notifyClosed();
      this.scheduleRestart();
    });
    child.on('error', () => this.retire(gen, 'child process error'));
    child.once('exit', (code, signal) => {
      if (!gen.retiring) this.options.log?.('KataGo exited unexpectedly', String(code ?? signal));
      this.invalidate(gen);
    });
    child.stdin.on('error', () => this.retire(gen, 'stdin error'));
    child.stdout.on('error', () => this.retire(gen, 'stdout error'));
    child.stderr.on('error', () => this.retire(gen, 'stderr error'));
    child.stderr.on('data', (chunk: Buffer) => {
      this.options.log?.('KataGo stderr', chunk.subarray(0, 2048).toString('utf8'));
    });
    this.readLines(gen);
    const probeLevel = humanModel === undefined ? undefined : 'beginner';
    const startupVisits = probeLevel === undefined ? 16 : VISITS[probeLevel];
    void this.query(gen, [], createRulePosition(), startupVisits, this.options.startupMs ?? 60_000, probeLevel).then(() => {
      if (!gen.retiring) {
        gen.readySince = Date.now();
        this.options.log?.(humanModel === undefined ? 'KataGo ready' : 'KataGo ready with Human SL');
      }
    }, () => this.retire(gen, 'warmup failed'));
  }

  async move(moves: readonly Move[], position: RulePosition, level: Level, signal: AbortSignal,
    setup?: AiGameSetup): Promise<Move> {
    const gen = this.generation;
    const humanLevel = isHumanLevel(level) ? level : undefined;
    if (humanLevel !== undefined && !this.humanReady) throw new ServiceError('HUMAN_MODEL_UNAVAILABLE');
    if (!gen || !this.ready) throw new ServiceError('ENGINE_UNAVAILABLE');
    if (gen.job) throw new ServiceError('ENGINE_BUSY');
    return this.query(gen, moves, position, VISITS[level], this.options.moveMs ?? 5_000, humanLevel, signal, setup);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.restart);
    this.restart = undefined;
    const gen = this.generation;
    if (gen) {
      this.retire(gen, 'shutdown');
      await gen.closed;
    }
  }

  private scheduleRestart(): void {
    if (this.stopped) return;
    const delay = Math.min(10_000, (this.options.retryBaseMs ?? 250) * 2 ** Math.min(this.failures++, 8));
    this.restart = setTimeout(() => {
      this.restart = undefined;
      this.launch();
    }, delay);
  }

  private disableFailedHumanModel(): void {
    if (this.stopped || this.humanModel === undefined) return;
    this.humanModel = undefined;
    this.options.log?.('KataGo Human SL warmup failed; retrying without Human SL until service restart');
  }

  private invalidate(gen: Generation): void {
    if (gen.retiring) return;
    gen.retiring = true;
    if (gen.readySince === undefined) this.disableFailedHumanModel();
    else if (Date.now() - gen.readySince >= 30_000) this.failures = 0;
    const job = gen.job;
    if (job) {
      this.release(gen, job);
      if (!job.draining) job.reject(new ServiceError('ENGINE_UNAVAILABLE'));
    }
  }

  private retire(gen: Generation, reason: string): void {
    if (gen.retiring) return;
    this.invalidate(gen);
    this.options.log?.('KataGo retiring', reason);
    gen.stopChild();
  }

  private release(gen: Generation, job: Job): void {
    clearTimeout(job.timer);
    job.detach();
    gen.job = undefined;
  }

  private query(gen: Generation, moves: readonly Move[], position: RulePosition, visits: number,
    timeout: number, humanLevel: HumanLevel | undefined, signal?: AbortSignal, setup?: AiGameSetup): Promise<Move> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new ServiceError('ENGINE_UNAVAILABLE'));
        return;
      }
      const id = randomUUID();
      const onAbort = () => this.cancel(gen, job, new ServiceError('ENGINE_UNAVAILABLE'));
      const job: Job = {
        id, position, humanLevel, rng: signal ? this.options.rng : () => 0, draining: false, resolve, reject,
        detach: () => signal?.removeEventListener('abort', onAbort),
        timer: setTimeout(() => {
          if (!signal) this.retire(gen, 'warmup timeout');
          else this.cancel(gen, job, new ServiceError('ENGINE_TIMEOUT'));
        }, timeout),
      };
      gen.job = job;
      signal?.addEventListener('abort', onAbort, { once: true });
      this.send(gen, makeQuery(id, moves, visits, humanLevel, setup));
    });
  }

  private cancel(gen: Generation, job: Job, error: ServiceError): void {
    if (gen.job !== job || job.draining) return;
    job.draining = true;
    job.detach();
    clearTimeout(job.timer);
    job.timer = setTimeout(() => this.retire(gen, 'terminate did not finish'), this.options.drainMs ?? 500);
    job.reject(error);
    this.send(gen, { id: randomUUID(), action: 'terminate', terminateId: job.id, turnNumbers: [job.position.actionCount] });
  }

  private send(gen: Generation, command: object): void {
    try {
      gen.child.stdin.write(JSON.stringify(command) + '\n', (error) => {
        if (error) this.retire(gen, 'write failed');
      });
    } catch {
      this.retire(gen, 'write failed');
    }
  }

  private readLines(gen: Generation): void {
    let parts: Buffer[] = [];
    let size = 0;
    gen.child.stdout.on('data', (chunk: Buffer) => {
      let offset = 0;
      while (!gen.retiring && offset < chunk.length) {
        const newline = chunk.indexOf(10, offset);
        const part = chunk.subarray(offset, newline < 0 ? chunk.length : newline);
        size += part.length;
        if (size > MAX_LINE_BYTES) {
          this.retire(gen, 'stdout line too long');
          break;
        }
        if (part.length) parts.push(part);
        if (newline < 0) break;
        const line = Buffer.concat(parts, size).toString('utf8');
        parts = [];
        size = 0;
        offset = newline + 1;
        if (!line.trim()) continue;
        try {
          this.receive(gen, JSON.parse(line));
        } catch {
          this.retire(gen, 'malformed stdout');
        }
      }
    });
  }

  private receive(gen: Generation, value: unknown): void {
    const job = gen.job;
    const response = object(value);
    if (!job || !response || response.id !== job.id || response.action !== undefined) return;
    // Query-scoped errors are terminal (unlike warnings); the terminate ACK has
    // its own ID. A draining query only releases on the original final reply.
    if (!job.draining && typeof response.error === 'string') {
      this.release(gen, job);
      job.reject(new ServiceError('ENGINE_RESULT_INVALID'));
      return;
    }
    if (response.turnNumber !== job.position.actionCount || response.isDuringSearch !== false) return;
    this.release(gen, job);
    if (job.draining) return;
    const move = job.humanLevel === undefined ? selectMove(response.moveInfos, job.position)
      : selectHumanMove(response.humanPolicy, response.moveInfos, job.position, job.rng);
    if (move === undefined) job.reject(new ServiceError('ENGINE_RESULT_INVALID'));
    else job.resolve(move);
  }
}
