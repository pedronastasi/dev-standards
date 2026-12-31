// The shapes that more than one module passes around.

/** One problem the model reported, checked. */
export type Finding = {
  severity: string;
  blocking: boolean;
  /** '' when the finding names no file. */
  file: string;
  line?: number | undefined;
  problem: string;
  fix: string;
  source?: string;
  /** Set when it would block but its evidence was not found. */
  downgraded?: boolean;
};

export type Review = {
  findings: Finding[];
  verdict: string;
  /** The effort of the second request, when the first answer could not be read. */
  retriedAt?: string;
};

/** Reads the model's answer as a review; throws when it is not one. */
export type ParseReview = (text: string) => Review;

/** Texts by path, or by `owner/name:path` for another repository's. */
export type Texts = Map<string, string>;

/** A file of the pull request, as GitHub lists it. */
export type ChangedFile = {
  filename: string;
  previous_filename?: string;
  status?: string;
  patch?: string | undefined;
  /** Set by withholdPrivate: listed by name only. */
  private?: boolean;
};

export type LineRange = { start: number; end: number };

export type User = { login: string; type?: string };

/** A comment on the pull request or on a line of it, or a submitted review. */
export type Comment = {
  id?: number;
  user?: User | null;
  body?: string | null;
  created_at?: string;
  submitted_at?: string;
  path?: string;
  line?: number | null;
  original_line?: number | null;
};

export type Reply = {
  author: string;
  body: string;
  /** Where to react to it, below the repository's address. */
  comment?: string;
};

export type EarlierReview = { sha: string; since: string; findings: number | undefined };

/** A repository, as GitHub describes it. */
export type RepositoryRecord = {
  full_name: string;
  private?: boolean;
  visibility?: string;
  description?: string | null;
  default_branch?: string;
  pushed_at?: string | null;
  owner?: { type?: string };
};

export type PullRequest = {
  state: string;
  draft?: boolean;
  title: string;
  body?: string | null;
  user?: User | null;
  head: { sha: string; repo?: { full_name: string } | null };
  base?: { repo?: RepositoryRecord };
};

/** An issue the pull request links, as the model gets it. */
export type LinkedIssue = { number: number; title: string; state: string; text: string };

/** The linked issues that were read, and those that were not. */
export type IssuesRead = {
  read: LinkedIssue[];
  /** Those read only in part. */
  cut: number[];
  left: { number: number; why: string }[];
  /** How many more numbers were linked than GitHub was asked about. */
  unasked: number;
};

/** A record a text addresses: an issue or a pull request, in a repository. */
export type Reference = { repository: string; number: number };

/** A pull request the pull request links, as the model gets it. */
export type LinkedPullRequest = {
  repository: string;
  number: number;
  /** How a finding names it as its source. */
  source: string;
  title: string;
  state: string;
  merged: boolean;
  text: string;
};

/** The linked pull requests read, and those that were not. */
export type PullRequestsRead = {
  /** The pull request's own repository, which `#12` alone names. */
  repository: string;
  read: LinkedPullRequest[];
  /** Those read only in part. */
  cut: Reference[];
  left: (Reference & { why: string })[];
  /** How many more numbers were linked than GitHub was asked about. */
  unasked: number;
};

export type Log = (line: string) => void;

/** The folders and files where a repository keeps its rules. */
export type Layout = { specs: string[]; adrs: string[]; constitutions: string[] };

export type Refused = { name: string; why: string };

/** What a review read, and what it could not, for the summary. */
export type ReadContext = {
  read?: string[];
  changed?: number;
  cut?: string[];
  left?: string[];
  notFound?: string[];
  withheld?: string[];
  explored?: string[];
  refused?: Refused[] | undefined;
  note?: string | undefined;
  stopped?: string;
  issues?: IssuesRead | undefined;
  pulls?: PullRequestsRead | undefined;
};

export type Files = Map<string, Buffer>;

/** A repository the tools may read. */
export type Repository = { name: string; own: boolean; files: () => Promise<Files> };

export type Offered = { name: string; description: string };

/** The GitHub App that reads private repositories. */
export type App = { id: string; privateKey: string };

/** The other repositories a review may open. */
export type OtherRepositories = {
  available: Offered[];
  open: (name: string) => Promise<Repository>;
  refused: Refused[];
  refuse: (name: string, why: string) => Error;
  note: string;
};

export type ToolLimits = {
  calls: number;
  callChars: number;
  totalChars: number;
  repositories?: number;
};

export type ToolResult = { call: string; text: string };

/** What createTools gives. */
export type Tools = {
  definitions: object[];
  own: Repository;
  available: Offered[];
  material: Texts;
  foreign: Set<string>;
  results: ToolResult[];
  used: { calls: number; chars: number };
  limits: ToolLimits;
  limitReached: () => string;
  run: (name: string | undefined, json: string | undefined) => Promise<string>;
};

/** What a review asks the model, and where. */
export type ModelRequest = {
  baseUrl: string;
  apiKey: string;
  model: string;
  reasoningEffort: string;
  system: string;
  user: string;
};

export type Usage = {
  prompt_tokens?: number;
  prompt_cache_hit_tokens?: number;
  completion_tokens?: number;
  completion_tokens_details?: { reasoning_tokens?: number };
};

export type ToolCall = { id: string; function?: { name?: string; arguments?: string } };

export type ModelMessage = { content?: string | null; tool_calls?: ToolCall[] };

/** The model's API answer, as far as it is read. */
export type ModelAnswer = {
  choices?: { message?: ModelMessage; finish_reason?: string }[];
  usage?: Usage;
};
