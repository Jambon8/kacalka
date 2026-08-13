export interface StorageStatus {
  /** True when the browser has promised not to evict this origin's data. */
  persisted: boolean
  supported: boolean
  usageBytes?: number
  quotaBytes?: number
}

/**
 * Asks the browser to make our IndexedDB exempt from eviction.
 *
 * Without this, a browser under storage pressure may clear the database — which
 * for a local-only app means losing every workout. Chrome grants it silently to
 * installed PWAs and to sites you engage with; elsewhere it may simply say no,
 * which is why the answer is surfaced in Settings rather than assumed.
 */
export async function requestPersistence(): Promise<StorageStatus> {
  if (!navigator.storage?.persist) return { persisted: false, supported: false }

  const already = await navigator.storage.persisted()
  const persisted = already || (await navigator.storage.persist())
  return { ...(await storageEstimate()), persisted, supported: true }
}

export async function storageStatus(): Promise<StorageStatus> {
  if (!navigator.storage?.persisted) return { persisted: false, supported: false }
  return {
    ...(await storageEstimate()),
    persisted: await navigator.storage.persisted(),
    supported: true,
  }
}

async function storageEstimate(): Promise<{ usageBytes?: number; quotaBytes?: number }> {
  if (!navigator.storage?.estimate) return {}
  const { usage, quota } = await navigator.storage.estimate()
  return { usageBytes: usage, quotaBytes: quota }
}

export function formatBytes(bytes: number): string {
  const KB = 1024
  const MB = KB * 1024
  const GB = MB * 1024
  if (bytes < KB) return `${bytes} B`
  if (bytes < MB) return `${(bytes / KB).toFixed(0)} KB`
  if (bytes < GB) return `${(bytes / MB).toFixed(1)} MB`
  return `${(bytes / GB).toFixed(1)} GB`
}
