import {AUTHORIZATION_STATUS} from './constants';

const NOTICES = {
  [AUTHORIZATION_STATUS.REVIEW]: ['Ready to continue', 'Continue authorization'],
  [AUTHORIZATION_STATUS.WAITING]: ['Waiting for confirmation', 'View progress'],
  [AUTHORIZATION_STATUS.CONFIRMED]: ['Ready to continue', 'Continue authorization'],
  [AUTHORIZATION_STATUS.EXPIRED]: ['Needs attention', 'Review request'],
};

// Rebuilt from durable public summaries, independently of dismissible notices.
export const authorizationNotifications = (jobs, accountHash) =>
  Object.values(jobs || {})
    .filter(job => job.accountHash === accountHash && NOTICES[job.status])
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(job => {
      const [statusText, body] = NOTICES[job.status];
      return {
        uid: `app-authorization:${job.id}`,
        kind: 'app-authorization',
        jobId: job.id,
        persistent: true,
        title: ['App authorization', ` — ${statusText}`],
        statusText,
        accessibilityHint: 'Opens this saved authorization request',
        body,
        isActionable: () => true,
        onAction: props =>
          props.navigation.navigate('DeepLink', {
            screen: 'AppAuthorizationRequestInfo',
            params: {jobId: job.id},
          }),
      };
    });
