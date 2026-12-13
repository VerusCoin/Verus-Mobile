/*
  This component represents the screen the user can use to oversee all of the
  services they can connect to Verus Mobile
*/  

import React, { Component } from "react"
import { connect } from 'react-redux'
import { clearSecureLoadingData } from "../../../actions/actionCreators";
import { ServicesOverviewRender } from "./ServicesOverview.render"
import {
  CONNECTED_APPS_SERVICE_ID,
  CONNECTED_SERVICE_DISPLAY_INFO,
  VERUSID_SERVICE_ID,
} from "../../../utils/constants/services";
import { isExperimentalGenericRequestsEnabled } from "../../../utils/deeplink/experimentalDeeplinks";
import { requestServiceStoredData } from "../../../utils/auth/authBox";

const hasEntries = value =>
  value != null && typeof value === 'object' && Object.keys(value).length > 0;

/**
 * Whether the profile's local VerusID service data records anything Connected
 * Apps manages: an authorization or removal job, or a managed storage
 * identity. This reads local state only; it never queries a chain.
 */
export const hasLocalConnectedAppsState = (data, accountHash) => {
  const jobs = data?.authorizationJobs;
  if (
    hasEntries(jobs?.jobs) &&
    (accountHash == null || jobs.accountHash === accountHash)
  ) {
    return true;
  }

  return Object.values(data?.storage_ids || {}).some(hasEntries);
};

class ServicesOverview extends Component {
  constructor(props) {
    super(props);
    this.state = { hasLocalConnectedApps: false };
    this.mounted = false;
    this.localStateRequest = 0;
  }

  componentDidMount() {
    this.mounted = true;
    this.loadLocalConnectedAppsState();

    if (this.props.passthrough && this.props.passthrough.service) {
      this.openService(this.props.passthrough.service)
      this.props.dispatch(clearSecureLoadingData())
    }
  }

  componentDidUpdate(prevProps) {
    if (
      prevProps.verusIdServiceData !== this.props.verusIdServiceData ||
      prevProps.accountHash !== this.props.accountHash
    ) {
      this.loadLocalConnectedAppsState();
    }
  }

  componentWillUnmount() {
    this.mounted = false;
  }

  // The tile must stay reachable with Experimental deeplinks off whenever the
  // profile already has approvals, storage or unfinished jobs to manage.
  async loadLocalConnectedAppsState() {
    const request = ++this.localStateRequest;
    const accountHash = this.props.accountHash;
    let hasLocalConnectedApps = false;

    try {
      hasLocalConnectedApps = hasLocalConnectedAppsState(
        await requestServiceStoredData(VERUSID_SERVICE_ID),
        accountHash,
      );
    } catch (_) {
      // An unreadable store shows nothing extra; job summaries still apply.
    }

    if (
      this.mounted &&
      request === this.localStateRequest &&
      accountHash === this.props.accountHash &&
      hasLocalConnectedApps !== this.state.hasLocalConnectedApps
    ) {
      this.setState({ hasLocalConnectedApps });
    }
  }

  isServiceAvailable(service) {
    if (!CONNECTED_SERVICE_DISPLAY_INFO[service]?.experimental) return true;
    if (this.props.experimentalRequestsEnabled) return true;

    return (
      service === CONNECTED_APPS_SERVICE_ID &&
      (this.props.hasAuthorizationJobs || this.state.hasLocalConnectedApps)
    );
  }

  openService(service) {
    if (!this.isServiceAvailable(service)) return;
    this.props.navigation.navigate("Service", { service });
  }

  render() {
    return ServicesOverviewRender.call(this);
  }
}

const mapStateToProps = (state) => {
  const accountHash = state.authentication.activeAccount?.accountHash;

  return {
    passthrough: state.secureLoading.successData,
    activeAccount: state.authentication.activeAccount,
    accountHash,
    experimentalRequestsEnabled: isExperimentalGenericRequestsEnabled(state),
    // Durable job summaries published when the VerusID channel opens.
    hasAuthorizationJobs: Object.values(
      state.channelStore_verusid?.authorizationJobs || {},
    ).some(job => job?.accountHash === accountHash),
    verusIdServiceData: state.services?.stored?.[VERUSID_SERVICE_ID],
  }
};

export default connect(mapStateToProps)(ServicesOverview);
