export type UserRole = 'admin' | 'fab_lead' | 'inspector' | 'machinist' | 'designer';
export type PriorityLevel = 'critical' | 'high' | 'normal' | 'low';
export type PrintStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'archived';
export type AssignmentStatus =
  | 'assigned'
  | 'in_progress'
  | 'awaiting_inspection'
  | 'remake_required'
  | 'completed'
  | 'withdrawn'
  | 'cancelled';
export type FailureCategory =
  | 'dimensional_issue'
  | 'surface_finish'
  | 'wrong_material'
  | 'wrong_revision'
  | 'damaged'
  | 'incomplete_features'
  | 'other';
export type RemakeMode = 'offered' | 'reassigned' | 'returned_to_pool';

export const FAILURE_CATEGORY_LABELS: Record<FailureCategory, string> = {
  dimensional_issue: 'Dimensional Issue',
  surface_finish: 'Surface Finish',
  wrong_material: 'Wrong Material',
  wrong_revision: 'Wrong Revision',
  damaged: 'Damaged',
  incomplete_features: 'Incomplete Features',
  other: 'Other',
};

export interface UserProfile {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  slack_user_id: string | null;
  max_active_assignments: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PrintRevision {
  id: string;
  print_id: string;
  revision_code: string;
  google_drive_file_id: string | null;
  google_drive_web_view_link: string | null;
  change_notes: string | null;
  is_current: boolean;
  uploaded_by: string | null;
  created_at: string;
}

export interface PrintRecord {
  id: string;
  part_number: string;
  part_name: string;
  subsystem: string | null;
  material: string | null;
  required_quantity: number;
  priority: PriorityLevel;
  status: PrintStatus;
  current_revision_id: string | null;
  created_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  due_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  current_revision?: PrintRevision | null;
}

export interface PrintQuantitySummary {
  print_id: string;
  required_quantity: number;
  accepted_quantity: number;
  outstanding_reserved_quantity: number;
  available_quantity: number;
}

export interface AssignmentRecord {
  id: string;
  print_id: string;
  revision_id: string;
  machinist_id: string;
  assigned_by: string | null;
  parent_assignment_id: string | null;
  assigned_quantity: number;
  quantity_completed_unsubmitted: number;
  quantity_submitted: number;
  quantity_accepted: number;
  quantity_rejected: number;
  priority: PriorityLevel;
  status: AssignmentStatus;
  due_date: string | null;
  is_overdue: boolean;
  override_eligibility: boolean;
  started_at: string | null;
  last_submitted_at: string | null;
  completed_at: string | null;
  withdrawn_at: string | null;
  withdrawn_reason: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  print?: PrintRecord;
  revision?: PrintRevision;
  machinist?: UserProfile;
}

export interface InspectionRecord {
  id: string;
  assignment_id: string;
  print_id: string;
  revision_id: string;
  machinist_id: string;
  inspector_id: string;
  quantity_passed: number;
  quantity_failed: number;
  remake_resolved_quantity: number;
  failure_category: FailureCategory | null;
  notes: string | null;
  inspected_at: string;
  print?: PrintRecord;
  revision?: PrintRevision;
  machinist?: UserProfile;
  inspector?: UserProfile;
}
