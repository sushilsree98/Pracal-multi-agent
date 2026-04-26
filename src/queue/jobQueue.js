import { createLogger } from "../utils/logger.js";

const log = createLogger("jobQueue");

/**
 * @typedef {Object} QueuedJob
 * @property {string} simulationId
 * @property {object} jobPayload        — the full job object passed to runSimulationJob
 * @property {() => Promise<void>} run  — the function that actually runs the simulation
 * @property {'waiting' | 'running' | 'done'} state
 * @property {number} enqueuedAt
 */

/**
 * Simple in-process FIFO job queue with bounded concurrency.
 *
 * - Jobs are identified by `simulationId` (unique per simulation).
 * - When a job finishes (success or error), the next waiting job is started.
 * - Position 0 means "currently running".
 * - Emits position-change callbacks so the controller can push PubNub events.
 */
class SimulationQueue {
  /**
   * @param {{ maxConcurrency?: number, maxQueueSize?: number }} opts
   */
  constructor({ maxConcurrency = 2, maxQueueSize = 20 } = {}) {
    /** @type {number} */
    this.maxConcurrency = maxConcurrency;
    /** @type {number} */
    this.maxQueueSize = maxQueueSize;

    /**
     * Ordered list of all jobs (running + waiting). Running jobs are at the front.
     * @type {QueuedJob[]}
     */
    this._jobs = [];

    /**
     * Listeners notified whenever queue positions shift.
     * Callback receives an array of `{ simulationId, position }`.
     * @type {Set<(updates: Array<{simulationId: string, position: number}>) => void>}
     */
    this._positionListeners = new Set();

    log.info(`initialised: concurrency=${maxConcurrency}, maxQueue=${maxQueueSize}`);
  }

  // ── public API ──────────────────────────────────────────────────────

  /**
   * Add a job to the queue. Returns the initial queue position and depth.
   * Throws if the queue is full.
   *
   * @param {string} simulationId
   * @param {object} jobPayload
   * @param {() => Promise<void>} runFn
   * @returns {{ position: number, queueDepth: number }}
   */
  enqueue(simulationId, jobPayload, runFn) {
    // Prevent duplicates
    if (this._jobs.some((j) => j.simulationId === simulationId)) {
      const pos = this.getPosition(simulationId);
      return { position: pos, queueDepth: this._jobs.length };
    }

    const waitingCount = this._jobs.filter((j) => j.state === "waiting").length;
    if (waitingCount >= this.maxQueueSize) {
      const err = new Error("Simulation queue is full. Please try again later.");
      err.statusCode = 429;
      throw err;
    }

    /** @type {QueuedJob} */
    const entry = {
      simulationId,
      jobPayload,
      run: runFn,
      state: "waiting",
      enqueuedAt: Date.now(),
    };
    this._jobs.push(entry);

    const position = this._positionOf(simulationId);
    log.info(`enqueued ${simulationId} at position ${position} (depth=${this._jobs.length})`);

    // Kick the drain loop (may start this job immediately if slots are available)
    this._drain();

    return { position: this._positionOf(simulationId), queueDepth: this._jobs.length };
  }

  /**
   * Returns the queue position of a simulation:
   *   0  = currently running
   *   N  = Nth in the waiting line
   *  -1  = not found (already completed or never enqueued)
   *
   * @param {string} simulationId
   * @returns {number}
   */
  getPosition(simulationId) {
    return this._positionOf(simulationId);
  }

  /**
   * @returns {{ running: number, waiting: number, total: number }}
   */
  getStats() {
    const running = this._jobs.filter((j) => j.state === "running").length;
    const waiting = this._jobs.filter((j) => j.state === "waiting").length;
    return { running, waiting, total: running + waiting };
  }

  /**
   * Register a listener that fires whenever queue positions change.
   * @param {(updates: Array<{simulationId: string, position: number}>) => void} fn
   */
  onPositionChange(fn) {
    this._positionListeners.add(fn);
  }

  /**
   * @param {(updates: Array<{simulationId: string, position: number}>) => void} fn
   */
  offPositionChange(fn) {
    this._positionListeners.delete(fn);
  }

  // ── internals ───────────────────────────────────────────────────────

  /**
   * @param {string} simulationId
   * @returns {number}  position (0-based among waiting jobs), 0 if running, -1 if absent
   */
  _positionOf(simulationId) {
    const waitingJobs = this._jobs.filter((j) => j.state === "waiting");
    const runningIdx = this._jobs.findIndex(
      (j) => j.simulationId === simulationId && j.state === "running",
    );
    if (runningIdx !== -1) return 0;

    const wIdx = waitingJobs.findIndex((j) => j.simulationId === simulationId);
    if (wIdx !== -1) return wIdx + 1; // 1-based position in queue

    return -1;
  }

  /**
   * Start as many waiting jobs as allowed by concurrency, then emit position updates.
   */
  _drain() {
    const running = this._jobs.filter((j) => j.state === "running").length;
    const available = this.maxConcurrency - running;

    if (available <= 0) return;

    const toStart = this._jobs
      .filter((j) => j.state === "waiting")
      .slice(0, available);

    for (const job of toStart) {
      job.state = "running";
      log.info(`starting ${job.simulationId}`);
      this._executeJob(job);
    }

    // After state changes, broadcast updated positions to all waiting jobs
    this._broadcastPositions();
  }

  /**
   * @param {QueuedJob} job
   */
  _executeJob(job) {
    // Run the job and handle completion
    void job
      .run()
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        log.error(`job ${job.simulationId} failed: ${msg}`);
      })
      .finally(() => {
        this._removeJob(job.simulationId);
        this._drain();
      });
  }

  /**
   * Remove a completed job from the list.
   * @param {string} simulationId
   */
  _removeJob(simulationId) {
    const idx = this._jobs.findIndex((j) => j.simulationId === simulationId);
    if (idx !== -1) {
      this._jobs.splice(idx, 1);
      log.info(`removed ${simulationId} (remaining=${this._jobs.length})`);
    }
  }

  /**
   * Notify all position-change listeners with the current positions of every waiting job.
   */
  _broadcastPositions() {
    if (this._positionListeners.size === 0) return;

    const updates = this._jobs
      .filter((j) => j.state === "waiting" || j.state === "running")
      .map((j) => ({
        simulationId: j.simulationId,
        position: this._positionOf(j.simulationId),
      }));

    for (const listener of this._positionListeners) {
      try {
        listener(updates);
      } catch (e) {
        log.error(`position listener error: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
}

/** @type {SimulationQueue | null} */
let _instance = null;

/**
 * Get (or create) the singleton queue instance.
 *
 * @param {{ maxConcurrency?: number, maxQueueSize?: number }} [opts]
 * @returns {SimulationQueue}
 */
export function getQueue(opts) {
  if (!_instance) {
    _instance = new SimulationQueue(opts);
  }
  return _instance;
}
