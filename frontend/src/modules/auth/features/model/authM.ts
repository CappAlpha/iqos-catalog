import { makeAutoObservable, runInAction } from "mobx";

import { ApiError } from "@/shared/api";

import type { AuthSession } from "../api/auth-session";
import type {
  ICredentials,
  TAuthView,
  TCredentialAction,
  TCredentialResult,
} from "./types";

export class AuthModel {
  view: TAuthView = { status: "loading" };
  isSubmitting = false;
  allUnconfirmed = false;
  private readonly session: AuthSession | null;

  constructor(
    createSession: (publish: (view: TAuthView) => void) => AuthSession | null,
  ) {
    this.session = createSession((view) => this.publish(view));
    if (!this.session) this.view = { status: "unavailable" };

    makeAutoObservable<this, "session">(
      this,
      { session: false },
      { autoBind: true },
    );
  }

  get user() {
    return this.view.status === "active" ? this.view.user : null;
  }

  reconcile(verifyProfile = false): Promise<void> {
    return this.session?.reconcile(verifyProfile) ?? Promise.resolve();
  }

  async restore(expectedView: TAuthView): Promise<void> {
    if (this.view === expectedView) await this.session?.restore();
  }

  watchLogout(): () => void {
    return this.session?.watchLogout() ?? (() => {});
  }

  withUserAccess = <T>(
    ownerId: string,
    request: (token: string, signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    if (!this.session || this.user?.id !== ownerId) {
      return Promise.reject(new ApiError("SESSION_CHANGED"));
    }

    return this.session.withUserAccess(ownerId, request);
  };

  submit = async (
    action: TCredentialAction,
    credentials: ICredentials,
  ): Promise<TCredentialResult> => {
    if (!this.session || this.isSubmitting) {
      return {
        status: "failure",
        error: new ApiError("UNAVAILABLE"),
        registered: false,
      };
    }

    this.isSubmitting = true;
    try {
      return await this.session.signIn(action, credentials);
    } finally {
      runInAction(() => {
        this.isSubmitting = false;
      });
    }
  };

  async logout(all = false): Promise<void> {
    if (!this.session || this.isSubmitting) return;

    this.isSubmitting = true;
    try {
      const { allUnconfirmed } = await this.session.logout(all);
      runInAction(() => {
        this.allUnconfirmed = allUnconfirmed;
      });
    } finally {
      runInAction(() => {
        this.isSubmitting = false;
      });
    }
  }

  async finishLogout(expectedView: TAuthView): Promise<void> {
    if (
      this.view === expectedView &&
      expectedView.status === "logout-pending"
    ) {
      await this.logout();
    }
  }

  private publish = (view: TAuthView): void => {
    this.view = view;
    if (view.status === "guest" || view.status === "logout-pending") {
      this.allUnconfirmed = view.allUnconfirmed === true;
    }
  };
}
