/**
 * Automatic local backups: one each time the program opens and one at the end
 * of the business day — when the register is closed, or at END_OF_DAY_HOUR if
 * nobody closed it. They land in the managed backups folder next to manual
 * ones, so Settings lists them and can restore any of them.
 */
import * as fs from 'fs';
import * as path from 'path';
import { createBackup, getBackupDir, getDatabase, getSettingValue } from '../db';

export const AUTO_BACKUP_PREFIX = 'flo-backup-auto-';
export const AUTO_BACKUP_RETENTION_DAYS = 30;
export const END_OF_DAY_HOUR = 22;
const CHECK_INTERVAL_MS = 15 * 60_000;
const AUTO_BACKUP_PATTERN = /^flo-backup-auto-(\d{4}-\d{2}-\d{2})-(apertura|cierre)-\d{6}\.db$/;

export type AutoBackupMoment = 'apertura' | 'cierre';

interface StoreClock {
  date: string;
  hour: number;
  time: string;
}

/** Wall-clock date and time in the store's configured timezone. */
export function storeClock(at: Date, timezone?: string | null): StoreClock {
  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  };
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: timezone || undefined }).formatToParts(at);
  } catch {
    parts = new Intl.DateTimeFormat('en-CA', options).formatToParts(at);
  }
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '00';
  return {
    date: `${part('year')}-${part('month')}-${part('day')}`,
    hour: Number(part('hour')),
    time: `${part('hour')}${part('minute')}${part('second')}`,
  };
}

export function autoBackupFileName(date: string, moment: AutoBackupMoment, time: string): string {
  return `${AUTO_BACKUP_PREFIX}${date}-${moment}-${time}.db`;
}

/** Automatic backups older than the retention window. Manual and pre-migration backups never match. */
export function autoBackupsToPrune(fileNames: string[], today: string, retentionDays = AUTO_BACKUP_RETENTION_DAYS): string[] {
  const cutoff = new Date(`${today}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - retentionDays);
  const cutoffDate = cutoff.toISOString().slice(0, 10);
  return fileNames.filter((name) => {
    const match = AUTO_BACKUP_PATTERN.exec(name);
    return !!match && match[1] < cutoffDate;
  });
}

function autoBackupFiles(): string[] {
  const dir = getBackupDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => AUTO_BACKUP_PATTERN.test(name));
}

export function hasAutoBackup(date: string, moment: AutoBackupMoment): boolean {
  return autoBackupFiles().some((name) => name.startsWith(`${AUTO_BACKUP_PREFIX}${date}-${moment}-`));
}

class AutoBackupService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private stopped = true;

  start(): void {
    this.stopped = false;
    void this.run('apertura');
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.checkEndOfDay(), CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await this.queue;
  }

  /** End-of-day backup, e.g. right after the register is closed. */
  runClosing(): Promise<void> {
    return this.run('cierre');
  }

  private checkEndOfDay(): void {
    const clock = storeClock(new Date(), getSettingValue('timezone'));
    if (clock.hour >= END_OF_DAY_HOUR && !hasAutoBackup(clock.date, 'cierre')) void this.run('cierre');
  }

  // Serialised so an opening and a closing backup never race for the same file.
  private run(moment: AutoBackupMoment): Promise<void> {
    this.queue = this.queue
      .then(() => this.backup(moment))
      .catch((error) => console.error(`[AutoBackup] ${moment} backup failed:`, error));
    return this.queue;
  }

  private async backup(moment: AutoBackupMoment): Promise<void> {
    if (this.stopped) return;
    // Before setup there is nothing worth keeping.
    if (!getDatabase().prepare('SELECT 1 FROM users LIMIT 1').get()) return;

    const clock = storeClock(new Date(), getSettingValue('timezone'));
    const target = path.join(getBackupDir(), autoBackupFileName(clock.date, moment, clock.time));
    await createBackup(target);
    console.log(`[AutoBackup] ${moment} backup saved: ${target}`);

    for (const name of autoBackupsToPrune(autoBackupFiles(), clock.date)) {
      try {
        fs.unlinkSync(path.join(getBackupDir(), name));
      } catch (error) {
        console.warn(`[AutoBackup] Could not remove old backup ${name}:`, error);
      }
    }
  }
}

export const autoBackup = new AutoBackupService();
