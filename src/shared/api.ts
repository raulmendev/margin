// Shapes exchanged between the local server and the page.

export interface Meta {
  repo: string;
  root: string;
  base: string;
  head: string;
  branches: string[];
}

export interface ApiError {
  error: string;
}

/** 'pr' compares from where the branch split off (base...head); 'tips' compares the two tips (base..head). */
export type CompareMode = 'pr' | 'tips';
