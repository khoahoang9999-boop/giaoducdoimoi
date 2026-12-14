import firebaseConfig from '../firebase-applet-config.json';

const FIRESTORE_DOCUMENTS_BASE = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents`;
const APP_STATS_COLLECTION = 'app_stats';
const APP_ID_PATTERN = /^[0-9]{1,16}$/;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
}

function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function fetchAppStats(): Promise<Record<number, number>> {
  const url = `${FIRESTORE_DOCUMENTS_BASE}:runQuery?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: APP_STATS_COLLECTION }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'count' },
              op: 'GREATER_THAN_OR_EQUAL',
              value: { integerValue: '0' },
            },
          },
          limit: 50,
        },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    const rows = (await response.json()) as Array<{
      document?: {
        name?: string;
        fields?: {
          count?: { integerValue?: string; doubleValue?: number };
        };
      };
    }>;

    const counts: Record<number, number> = {};
    for (const row of rows) {
      const doc = row.document;
      if (!doc?.name || !doc.fields) continue;
      const idSegment = doc.name.split('/').pop() || '';
      const appId = Number(idSegment);
      const rawCount = doc.fields.count?.integerValue ?? doc.fields.count?.doubleValue;
      const count = typeof rawCount === 'string' ? Number(rawCount) : rawCount;
      if (Number.isInteger(appId) && typeof count === 'number' && Number.isFinite(count) && count >= 0) {
        counts[appId] = count;
      }
    }
    return counts;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, APP_STATS_COLLECTION);
  }
}

export function subscribeToAppStats(onCountsChange: (counts: Record<number, number>) => void) {
  let active = true;

  const sync = () => {
    void fetchAppStats()
      .then((counts) => {
        if (active) {
          onCountsChange(counts);
        }
      })
      .catch(() => {
        // Error already logged by handleFirestoreError
      });
  };

  sync();

  const handleVisibilityOrFocus = () => {
    if (document.visibilityState === 'visible') {
      sync();
    }
  };

  window.addEventListener('focus', handleVisibilityOrFocus);
  document.addEventListener('visibilitychange', handleVisibilityOrFocus);
  const intervalId = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      sync();
    }
  }, 30000);

  return () => {
    active = false;
    window.removeEventListener('focus', handleVisibilityOrFocus);
    document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    window.clearInterval(intervalId);
  };
}

export async function incrementAppViews(appId: number): Promise<number | null> {
  const appIdStr = String(appId);
  if (!APP_ID_PATTERN.test(appIdStr)) {
    throw new Error(`Invalid appId: ${appIdStr}`);
  }

  const docPath = `${APP_STATS_COLLECTION}/${appIdStr}`;
  const url = `${FIRESTORE_DOCUMENTS_BASE}:commit?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
  const documentName = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents/${docPath}`;

  try {
    const response = await fetch(url, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: documentName,
              fields: {
                appId: { stringValue: appIdStr },
              },
            },
            updateMask: {
              fieldPaths: ['appId'],
            },
            updateTransforms: [
              {
                fieldPath: 'count',
                increment: { integerValue: '1' },
              },
              {
                fieldPath: 'updatedAt',
                setToServerValue: 'REQUEST_TIME',
              },
            ],
          },
        ],
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    const result = (await response.json()) as {
      writeResults?: Array<{
        transformResults?: Array<{
          integerValue?: string;
        }>;
      }>;
    };

    const newCountRaw = result.writeResults?.[0]?.transformResults?.[0]?.integerValue;
    const newCount = newCountRaw !== undefined ? Number(newCountRaw) : NaN;
    return Number.isInteger(newCount) ? newCount : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}
