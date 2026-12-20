export interface UserOut {
  id: string
  email: string
  display_name: string | null
  last_seen_release?: string | null
  is_demo?: boolean
}

export interface AuthUserResponse {
  user: UserOut
}

export interface SignupRequest {
  email: string
  password: string
  display_name?: string | null
}

export interface LoginRequest {
  email: string
  password: string
}

export interface AuthApi {
  acknowledgeRelease(releaseId: string): Promise<void>
  me(): Promise<AuthUserResponse>
  signup(payload: SignupRequest): Promise<AuthUserResponse>
  login(payload: LoginRequest): Promise<AuthUserResponse>
  logout(): Promise<void>
}
