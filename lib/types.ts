export interface ConvertedDoc {
  title: string;
  source: string;
  content: string;
  published?: string;
  updated?: string;
}

export interface TopicGroup {
  topic: string;
  sources: number;
  content: string;
}

export interface ConvertRequest {
  mode: "separate" | "topic";
  topics?: string[];
}

export interface DetectedTopicsResponse {
  topics: string[];
  documents: Array<{ title: string; source: string }>;
}

export interface ConvertResponse {
  // base64-encoded zip
  zip: string;
  filename: string;
}
