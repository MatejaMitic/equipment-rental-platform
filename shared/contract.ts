export type Role = 'user' | 'admin';
export type EquipmentStatus = 'ready' | 'maintenance' | 'disabled';
export type ReservationStatus =
  | 'confirmed'
  | 'active'
  | 'completed'
  | 'expired'
  | 'unavailable'
  | 'cancelled';
export interface User {
  id: string;
  username: string;
  role: Role;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
}
export interface Equipment {
  id: string;
  name: string;
  type: string;
  description: string;
  rateCents: number;
  photoId: string;
  status: EquipmentStatus;
  version: number;
  statusReason?: string;
  statusAt?: number;
  statusBy?: string;
}
export interface Reservation {
  id: string;
  userId: string;
  equipmentId: string;
  start: number;
  end: number;
  rateCents: number;
  status: ReservationStatus;
  actualStart: number | null;
  actualEnd: number | null;
  totalCents: number;
  photoIds: string[];
  reason: string;
}
export interface Busy {
  equipmentId: string;
  start: number;
  end: number;
  status: 'confirmed' | 'active';
  overdue: boolean;
}
export interface Decision {
  status: EquipmentStatus;
  reason: string;
  adminId: string;
  at: number;
}
export interface Problem {
  id: string;
  equipmentId: string;
  userId: string;
  reservationId?: string | null;
  description: string;
  photoIds: string[];
  at: number;
  status: 'new' | 'resolved';
  version: number;
  decision?: Decision | null;
}
export interface Notice {
  id: string;
  reservationId: string;
  at: number;
  type: 'start' | 'end';
  text: string;
}
export interface View {
  serverNow: number;
  me: User;
  users: User[];
  equipment: Equipment[];
  reservations: Reservation[];
  calendar: Busy[];
  problems: Problem[];
  notifications: Notice[];
}
export interface Upload {
  data: string;
} // Complete JPEG or PNG data URL.
export interface Impact {
  expectedVersion: number;
  expectedImpact: string[];
  expectedActive: string[];
}
export interface ActionResult {
  id: string;
}
