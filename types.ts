
export interface CourseDay {
  id: number;
  title: string;
  subtitle: string;
  description: string;
  content: string;
  poster: string;
}

export interface SessionState {
  isActive: boolean;
  isConnecting: boolean;
  error: string | null;
  transcription: string;
}

export enum VoiceName {
  Puck = 'Puck',
  Charon = 'Charon',
  Kore = 'Kore',
  Fenrir = 'Fenrir',
  Zephyr = 'Zephyr'
}
