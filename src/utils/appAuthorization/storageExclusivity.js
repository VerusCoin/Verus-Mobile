// The same address can exist on several chains. A binding with no explicit
// storage system inherits the system of its grant.
export const storageBindingKey = (binding, systemID) =>
  `${binding.storageSystemID || systemID}:${binding.storageID}`;

export const isSameStorageApp = (app, appID, appSystemID) =>
  app.appId === appID && (app.appSystemId || app.systemId) === appSystemID;

export const assertAvailableAppStorage = (bindings, systemID, unavailable) => {
  if (
    bindings.some(binding =>
      unavailable.has(storageBindingKey(binding, systemID)),
    )
  ) {
    throw new Error(
      'This storage identity is reserved for another or unidentified app. Choose a different storage identity or reclaim it in Connected apps.',
    );
  }
};

// An open request reserves the storage saved with its selection until its
// grant confirms. Confirmed credentials and the wallet's managed storage
// records then establish which app uses it. `isConfirmed` reports a grant this
// session has already verified on chain.
export const pendingStorageForOtherApps = (
  jobs,
  app,
  network,
  isConfirmed = () => false,
) => {
  const unavailable = new Set();

  for (const job of Object.values(jobs)) {
    // Instances of the same app may share storage. An abandoned request holds
    // nothing once its deadline passes with no transaction outstanding.
    if (
      job.network !== network ||
      job.cancelled ||
      job.delivered ||
      isConfirmed(job) ||
      isSameStorageApp(app, job.appId, job.appSystemId || job.systemId) ||
      (!job.receipts?.length && Date.now() >= job.expiryTime * 1000)
    ) {
      continue;
    }

    for (const binding of job.storageBindings || []) {
      unavailable.add(storageBindingKey(binding, job.systemId));
    }
  }

  return unavailable;
};
