// Generated from contracts/openapi.yaml. Do not edit directly.

export interface components {
  schemas: {
    "JournalSnapshot": {
      "challenge_id": string
      "local_date": string
      "journal": string | null
      "journal_version": number
    }
    "JournalReadResult": {
      "journal": components['schemas']["JournalSnapshot"]
    }
    "JournalMutationResult": {
      "journal": components['schemas']["JournalSnapshot"]
      "account_revision": number
      "data_epoch": number
    }
    "SaveJournalRequest": {
      "command_id": string
      "data_epoch": number
      "base_version": number
      "journal": string
    }
    "AccountContext": {
      "timezone": "Asia/Ho_Chi_Minh"
      "account_date": string
      "week": components['schemas']["AccountWeek"]
      "account_revision": number
      "data_epoch": number
      "write_state": "open" | "locked_for_import"
      "active_import_operation_id"?: string | null
    }
    "AccountWeek": {
      "start_date": string
      "end_date": string
    }
    "Owner": {
      "id": number
      "name": string
      "email": string
    }
    "OwnerSession": {
      "owner": components['schemas']["Owner"]
    }
    "LoginRequest": {
      "email": string
      "password": string
      "redirect_to"?: string | null
    }
    "LoginResult": {
      "owner": components['schemas']["Owner"]
      "redirect_to": "/today" | "/challenges" | "/notes" | "/calendar" | "/settings"
    }
    "ApiError": {
      "message": string
      "code"?: "csrf_expired"
    }
    "ValidationError": {
      "message": string
      "errors": Record<string, Array<string>>
    }
    "FoundationHealth": {
      "status": "ok"
      "service": "noteflow-api"
    }
    "Challenge": {
      "id": string
      "name": string
      "description": string | null
      "start_date": string
      "archived_on"?: string | null
      "target_days": number
      "row_version": number
      "created_at": string
      "updated_at": string
    }
    "ChallengeSnapshot": {
      "id": string
      "name": string
      "description": string | null
      "start_date": string
      "archived_on"?: string | null
      "target_days": number
      "row_version": number
    }
    "WeekProgress": {
      "start_date": string
      "end_date": string
      "done_days": number
      "target_days": number
    }
    "TodayCompletion": {
      "local_date": string
      "is_done": boolean
      "completion_version": number
    }
    "ChallengeListItem": {
      "id": string
      "name": string
      "description": string | null
      "start_date": string
      "archived_on"?: string | null
      "target_days": number
      "row_version": number
      "created_at": string
      "updated_at": string
      "week_progress": components['schemas']["WeekProgress"]
      "today": components['schemas']["TodayCompletion"]
    }
    "ChallengeListResult": {
      "challenges": Array<components['schemas']["ChallengeListItem"]>
    }
    "CompletionSnapshot": {
      "challenge_id": string
      "local_date": string
      "is_done": boolean
      "completion_version": number
    }
    "CompletionMutationResult": {
      "completion": components['schemas']["CompletionSnapshot"]
      "week_progress": components['schemas']["WeekProgress"]
      "account_revision": number
      "data_epoch": number
    }
    "MarkCompletionRequest": {
      "command_id": string
      "data_epoch": number
      "is_done": boolean
      "base_completion_version": number
    }
    "ChallengeDetailResult": {
      "challenge": components['schemas']["Challenge"]
    }
    "ChallengeMutationResult": {
      "challenge": components['schemas']["Challenge"]
      "account_revision": number
      "data_epoch": number
    }
    "CreateChallengeRequest": {
      "command_id": string
      "data_epoch": number
      "name": string
      "description"?: string | null
      "target_days": number
    }
    "UpdateChallengeMetadataRequest": {
      "command_id": string
      "data_epoch": number
      "base_version": number
      "name": string
      "description"?: string | null
    }
    "ArchiveChallengeRequest": {
      "command_id": string
      "data_epoch": number
      "base_version": number
    }
    "ChallengeArchivedProblemDetails": {
      "message": string
      "code": "challenge_archived"
      "archived_on": string
    }
    "AfterArchiveProblemDetails": {
      "message": string
      "code": "after_archive"
      "archived_on": string
    }
    "StateProblemDetails": {
      "message": string
      "code": "stale_data_epoch" | "idempotency_key_reused" | "write_fence_active"
    }
    "ChallengeConflictProblemDetails": {
      "message": string
      "code": "version_conflict"
      "resource_id": string
      "current_version": number
      "current_snapshot": components['schemas']["ChallengeSnapshot"]
    }
    "JournalConflictProblemDetails": {
      "message": string
      "code": "version_conflict"
      "resource_id": string
      "current_version": number
      "current_snapshot": components['schemas']["JournalSnapshot"]
    }
    "ChallengeProblemDetails": components['schemas']["StateProblemDetails"] | components['schemas']["ChallengeConflictProblemDetails"] | components['schemas']["ChallengeArchivedProblemDetails"]
    "CompletionConflictProblemDetails": {
      "message": string
      "code": "version_conflict"
      "resource_id": string
      "current_version": number
      "current_snapshot": components['schemas']["CompletionSnapshot"]
    }
    "CompletionProblemDetails": components['schemas']["StateProblemDetails"] | components['schemas']["CompletionConflictProblemDetails"] | components['schemas']["AfterArchiveProblemDetails"]
    "ChallengeWeekDay": {
      "local_date": string
      "is_done": boolean
      "completion_version": number
      "has_journal": boolean
      "editable": boolean
      "not_editable_reason": "before_start" | "future" | "after_archive" | null
    }
    "CompletionRangeItem": {
      "local_date": string
      "challenge_id": string
      "challenge_name": string
    }
    "CompletionRangeResult": {
      "timezone": string
      "from": string
      "to": string
      "items": Array<components['schemas']["CompletionRangeItem"]>
    }
    "ChallengeWeek": {
      "start_date": string
      "end_date": string
      "has_previous": boolean
      "has_next": boolean
    }
    "WeekEvaluation": {
      "done_days": number
      "target_days": number
      "status": "in_progress" | "met" | "not_met" | "tracking_ended"
      "warm_up"?: boolean
    }
    "ChallengeProgressSummary": {
      "counting_from": string
      "warm_up_active": boolean
      "streak_unit": "week" | "day" | null
      "current_streak": number | null
      "longest_streak": number | null
      "current_target": number
      "pending_target": components['schemas']["PendingTarget"] | null
      "longest_streak_by_unit": {
      "week": number | null
      "day": number | null
    }
      "final": boolean
      "final_week_status": "met" | "tracking_ended" | null
    }
    "PendingTarget": {
      "target_days": number
      "effective_from": string
    }
    "SetPendingTargetRequest": {
      "command_id": string
      "data_epoch": number
      "base_version": number
      "target_days": number
    }
    "CancelPendingTargetRequest": {
      "command_id": string
      "data_epoch": number
      "base_version": number
    }
    "PendingTargetMutationResult": {
      "challenge": components['schemas']["Challenge"]
      "pending_target": components['schemas']["PendingTarget"] | null
      "account_revision": number
      "data_epoch": number
    }
    "ChallengeWeekDaysResult": {
      "week": components['schemas']["ChallengeWeek"]
      "days": Array<components['schemas']["ChallengeWeekDay"]>
      "evaluation"?: components['schemas']["WeekEvaluation"]
    }
    "JournalProblemDetails": components['schemas']["StateProblemDetails"] | components['schemas']["JournalConflictProblemDetails"] | components['schemas']["AfterArchiveProblemDetails"]
    "Notebook": {
      "id": string
      "name": string
      "is_default": boolean
      "row_version": number
      "note_count": number
      "created_at": string
      "updated_at": string
    }
    "NotebookListResult": {
      "notebooks": Array<components['schemas']["Notebook"]>
    }
    "NotebookMutationResult": {
      "notebook": components['schemas']["Notebook"]
      "account_revision": number
      "data_epoch": number
    }
    "NotebookDeletionResult": {
      "deleted_notebook_id": string
      "account_revision": number
      "data_epoch": number
    }
    "CreateNotebookRequest": {
      "command_id": string
      "data_epoch": number
      "name": string
    }
    "RenameNotebookRequest": {
      "command_id": string
      "data_epoch": number
      "base_version": number
      "name": string
    }
    "DeleteNotebookRequest": {
      "command_id": string
      "data_epoch": number
      "base_version": number
    }
    "NotebookConflictProblemDetails": {
      "message": string
      "code": "version_conflict"
      "resource_id": string
      "current_version": number
      "current_snapshot": components['schemas']["Notebook"]
    }
    "NotebookRuleProblemDetails": {
      "message": string
      "code": "notebook_is_default" | "notebook_not_empty"
    }
    "NotebookRenameProblemDetails": components['schemas']["StateProblemDetails"] | components['schemas']["NotebookConflictProblemDetails"]
    "NotebookDeleteProblemDetails": components['schemas']["StateProblemDetails"] | components['schemas']["NotebookConflictProblemDetails"] | components['schemas']["NotebookRuleProblemDetails"]
    "Note": {
      "id": string
      "notebook_id": string
      "title": string
      "body": string
      "label": string
      "row_version": number
      "content_version": number
      "membership_version": number
      "created_at": string
      "updated_at": string
    }
    "NoteListResult": {
      "notes": Array<components['schemas']["Note"]>
    }
    "NoteMutationResult": {
      "note": components['schemas']["Note"]
      "account_revision": number
      "data_epoch": number
    }
    "CreateNoteRequest": {
      "command_id": string
      "data_epoch": number
      "notebook_id": string
      "title": string
      "body": string
    }
    "UpdateNoteRequest": {
      "command_id": string
      "data_epoch": number
      "base_version": number
      "title": string
      "body": string
    }
    "MoveNoteRequest": {
      "command_id": string
      "data_epoch": number
      "base_membership_version": number
      "notebook_id": string
    }
    "DeleteNoteRequest": {
      "command_id": string
      "data_epoch": number
      "base_content_version": number
      "base_membership_version": number
    }
    "NoteDeletionResult": {
      "deleted_note_id": string
      "notebook_id": string
      "account_revision": number
      "data_epoch": number
    }
    "NoteConflictProblemDetails": {
      "message": string
      "code": "version_conflict"
      "resource_id": string
      "current_version": number
      "current_snapshot": components['schemas']["Note"]
    }
    "NoteContentProblemDetails": {
      "message": string
      "code": "note_empty"
    }
    "NoteUpdateProblemDetails": components['schemas']["StateProblemDetails"] | components['schemas']["NoteConflictProblemDetails"]
    "NoteSearchResult": {
      "id": string
      "notebook_id": string
      "notebook_name": string
      "label": string
      "snippet": string
      "row_version": number
    }
    "NoteSearchResultList": {
      "results": Array<components['schemas']["NoteSearchResult"]>
    }
    "Event": {
      "id": string
      "name": string
      "description": string | null
      "starts_at": string
      "ends_at": string
      "start_local": string
      "end_local": string
      "row_version": number
    }
    "EventRangeItem": {
      "id": string
      "name": string
      "description": string | null
      "starts_at": string
      "ends_at": string
      "start_local": string
      "end_local": string
      "row_version": number
      "local_dates": Array<string>
    }
    "EventRangeResult": {
      "timezone": string
      "from": string
      "to": string
      "events": Array<components['schemas']["EventRangeItem"]>
    }
    "EventResult": {
      "event": components['schemas']["Event"]
    }
    "EventMutationResult": {
      "event": components['schemas']["Event"]
      "account_revision": number
      "data_epoch": number
    }
    "CreateEventRequest": {
      "command_id": string
      "data_epoch": number
      "name": string
      "description"?: string | null
      "start_local": string
      "end_local": string
    }
    "UpdateEventRequest": {
      "command_id": string
      "data_epoch": number
      "base_version": number
      "name": string
      "description": string | null
      "start_local": string
      "end_local": string
    }
    "DeleteEventRequest": {
      "command_id": string
      "data_epoch": number
      "base_version": number
    }
    "EventDeletionResult": {
      "deleted_event_id": string
      "account_revision": number
      "data_epoch": number
    }
    "EventConflictProblemDetails": {
      "message": string
      "code": "version_conflict"
      "resource_id": string
      "current_version": number
      "current_snapshot": components['schemas']["Event"]
    }
    "EventProblemDetails": components['schemas']["StateProblemDetails"] | components['schemas']["EventConflictProblemDetails"]
    "BackupExportProblemDetails": {
      "message": string
      "code": "backup_export_failed"
    }
    "BackupPreflightSummary": {
      "schema_version": 1
      "exported_at": string
      "timezone": string
      "counts": components['schemas']["BackupCounts"]
      "done_days": number
      "journals": number
      "fingerprint": string
    }
    "BackupInvalidProblemDetails": {
      "message": string
      "code": "backup_invalid"
      "reason": "unreadable" | "not_a_backup" | "unsupported_version" | "incomplete" | "hash_mismatch" | "count_mismatch" | "invalid_record"
      "path": string
    }
    "BackupImportOperation": {
      "operation_id": string
      "status": "pending" | "succeeded" | "failed"
      "error_code": "restore_failed" | "restore_constraint_violation" | "restore_interrupted" | null
      "data_epoch": number
      "account_revision": number
      "finished_at": string | null
    }
    "BackupImportProblemDetails": {
      "message": string
      "code": "import_in_progress" | "stale_data_epoch" | "backup_fingerprint_mismatch" | "idempotency_key_reused" | "import_operation_not_found"
    }
    "BackupTooLargeProblemDetails": {
      "message": string
      "code": "backup_too_large"
      "max_bytes": number
    }
    "BackupUnsupportedMediaTypeProblemDetails": {
      "message": string
      "code": "backup_unsupported_media_type"
    }
    "BackupFile": {
      "format": "noteflow-backup"
      "schema_version": 1
      "exported_at": string
      "timezone": string
      "counts": components['schemas']["BackupCounts"]
      "payload_sha256": string
      "data": components['schemas']["BackupData"]
    }
    "BackupCounts": {
      "notebooks": number
      "notes": number
      "challenges": number
      "challenge_target_periods": number
      "challenge_daily_records": number
      "events": number
    }
    "BackupData": {
      "notebooks": Array<components['schemas']["BackupNotebook"]>
      "notes": Array<components['schemas']["BackupNote"]>
      "challenges": Array<components['schemas']["BackupChallenge"]>
      "challenge_target_periods": Array<components['schemas']["BackupChallengeTargetPeriod"]>
      "challenge_daily_records": Array<components['schemas']["BackupChallengeDailyRecord"]>
      "events": Array<components['schemas']["BackupEvent"]>
    }
    "BackupNotebook": {
      "id": string
      "name": string
      "is_default": boolean
      "created_at": string
      "updated_at": string
    }
    "BackupNote": {
      "id": string
      "notebook_id": string
      "title": string
      "body": string
      "created_at": string
      "updated_at": string
    }
    "BackupChallenge": {
      "id": string
      "name": string
      "description": string | null
      "start_date": string
      "archived_on": string | null
      "created_at": string
      "updated_at": string
    }
    "BackupChallengeTargetPeriod": {
      "challenge_id": string
      "effective_from": string
      "target_days": number
    }
    "BackupChallengeDailyRecord": {
      "challenge_id": string
      "local_date": string
      "is_done": boolean
      "journal": string | null
    }
    "BackupEvent": {
      "id": string
      "name": string
      "description": string | null
      "starts_at": string
      "ends_at": string
      "created_at": string
      "updated_at": string
    }
  }
}

export interface operations {
  "loginOwner": {
    path: "/login"
    method: "POST"
    parameters: Record<string, never>
    requestBody: {
      required: true
      content: {
        "application/json": {
      "email": string
      "password": string
      "redirect_to"?: string | null
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["LoginResult"]
        }
      }
      "419": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "429": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
    }
  }
  "logoutOwner": {
    path: "/logout"
    method: "POST"
    parameters: Record<string, never>
    responses: {
      "204": {
        content: Record<string, never>
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "419": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
    }
  }
  "getOwnerSession": {
    path: "/api/v1/session"
    method: "GET"
    parameters: Record<string, never>
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["OwnerSession"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
    }
  }
  "foundationHealth": {
    path: "/api/v1/foundation"
    method: "GET"
    parameters: Record<string, never>
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["FoundationHealth"]
        }
      }
    }
  }
  "getAccountContext": {
    path: "/api/v1/account"
    method: "GET"
    parameters: Record<string, never>
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["AccountContext"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
    }
  }
  "exportBackup": {
    path: "/api/v1/backup/export"
    method: "GET"
    parameters: Record<string, never>
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["BackupFile"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "500": {
        content: {
          "application/problem+json": components['schemas']["BackupExportProblemDetails"]
        }
      }
    }
  }
  "preflightBackupImport": {
    path: "/api/v1/backup/imports/preflight"
    method: "POST"
    parameters: Record<string, never>
    requestBody: {
      required: true
      content: {
        "application/json": {
      "format": "noteflow-backup"
      "schema_version": 1
      "exported_at": string
      "timezone": string
      "counts": components['schemas']["BackupCounts"]
      "payload_sha256": string
      "data": components['schemas']["BackupData"]
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["BackupPreflightSummary"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "413": {
        content: {
          "application/problem+json": components['schemas']["BackupTooLargeProblemDetails"]
        }
      }
      "415": {
        content: {
          "application/problem+json": components['schemas']["BackupUnsupportedMediaTypeProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/problem+json": components['schemas']["BackupInvalidProblemDetails"]
        }
      }
    }
  }
  "importBackup": {
    path: "/api/v1/backup/imports"
    method: "POST"
    parameters: {
      "query:operation_id": {
        name: "operation_id"
        in: "query"
        required: true
        schema: string
      }
      "query:data_epoch": {
        name: "data_epoch"
        in: "query"
        required: true
        schema: number
      }
      "query:fingerprint": {
        name: "fingerprint"
        in: "query"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "format": "noteflow-backup"
      "schema_version": 1
      "exported_at": string
      "timezone": string
      "counts": components['schemas']["BackupCounts"]
      "payload_sha256": string
      "data": components['schemas']["BackupData"]
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["BackupImportOperation"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["BackupImportProblemDetails"]
        }
      }
      "413": {
        content: {
          "application/problem+json": components['schemas']["BackupTooLargeProblemDetails"]
        }
      }
      "415": {
        content: {
          "application/problem+json": components['schemas']["BackupUnsupportedMediaTypeProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
          "application/problem+json": components['schemas']["BackupInvalidProblemDetails"] | components['schemas']["BackupImportProblemDetails"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["BackupImportProblemDetails"]
        }
      }
    }
  }
  "getBackupImport": {
    path: "/api/v1/backup/imports/{operation_id}"
    method: "GET"
    parameters: {
      "path:operation_id": {
        name: "operation_id"
        in: "path"
        required: true
        schema: string
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["BackupImportOperation"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/problem+json": components['schemas']["BackupImportProblemDetails"]
        }
      }
    }
  }
  "getChallenges": {
    path: "/api/v1/challenges"
    method: "GET"
    parameters: {
      "query:status": {
        name: "status"
        in: "query"
        required: false
        schema: "active" | "archived"
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["ChallengeListResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
    }
  }
  "createChallenge": {
    path: "/api/v1/challenges"
    method: "POST"
    parameters: Record<string, never>
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "name": string
      "description"?: string | null
      "target_days": number
    }
      }
    }
    responses: {
      "201": {
        content: {
          "application/json": components['schemas']["ChallengeMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["ChallengeProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "getChallenge": {
    path: "/api/v1/challenges/{id}"
    method: "GET"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["ChallengeDetailResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
    }
  }
  "updateChallengeMetadata": {
    path: "/api/v1/challenges/{id}"
    method: "PATCH"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "base_version": number
      "name": string
      "description"?: string | null
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["ChallengeMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["ChallengeProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "archiveChallenge": {
    path: "/api/v1/challenges/{id}/archive"
    method: "POST"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "base_version": number
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["ChallengeMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["ChallengeProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "getChallengeJournal": {
    path: "/api/v1/challenges/{id}/journals/{date}"
    method: "GET"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
      "path:date": {
        name: "date"
        in: "path"
        required: true
        schema: string
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["JournalReadResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
    }
  }
  "saveChallengeJournal": {
    path: "/api/v1/challenges/{id}/journals/{date}"
    method: "PUT"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
      "path:date": {
        name: "date"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "base_version": number
      "journal": string
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["JournalMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["JournalProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "markChallengeCompletion": {
    path: "/api/v1/challenges/{id}/completions/{date}"
    method: "PUT"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
      "path:date": {
        name: "date"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "is_done": boolean
      "base_completion_version": number
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["CompletionMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["CompletionProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "getChallengeWeekDays": {
    path: "/api/v1/challenges/{id}/weeks/{week_start}/days"
    method: "GET"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
      "path:week_start": {
        name: "week_start"
        in: "path"
        required: true
        schema: string
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["ChallengeWeekDaysResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
    }
  }
  "getChallengeProgressSummary": {
    path: "/api/v1/challenges/{id}/progress"
    method: "GET"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["ChallengeProgressSummary"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
    }
  }
  "setPendingTarget": {
    path: "/api/v1/challenges/{id}/pending-target"
    method: "PUT"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "base_version": number
      "target_days": number
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["PendingTargetMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["ChallengeProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "cancelPendingTarget": {
    path: "/api/v1/challenges/{id}/pending-target"
    method: "DELETE"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "base_version": number
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["PendingTargetMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["ChallengeProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "getNotebooks": {
    path: "/api/v1/notebooks"
    method: "GET"
    parameters: Record<string, never>
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["NotebookListResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
    }
  }
  "createNotebook": {
    path: "/api/v1/notebooks"
    method: "POST"
    parameters: Record<string, never>
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "name": string
    }
      }
    }
    responses: {
      "201": {
        content: {
          "application/json": components['schemas']["NotebookMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "renameNotebook": {
    path: "/api/v1/notebooks/{id}"
    method: "PATCH"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "base_version": number
      "name": string
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["NotebookMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["NotebookRenameProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "deleteNotebook": {
    path: "/api/v1/notebooks/{id}"
    method: "DELETE"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "base_version": number
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["NotebookDeletionResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["NotebookDeleteProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "getNotebookNotes": {
    path: "/api/v1/notebooks/{id}/notes"
    method: "GET"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["NoteListResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
    }
  }
  "createNote": {
    path: "/api/v1/notes"
    method: "POST"
    parameters: Record<string, never>
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "notebook_id": string
      "title": string
      "body": string
    }
      }
    }
    responses: {
      "201": {
        content: {
          "application/json": components['schemas']["NoteMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
          "application/problem+json": components['schemas']["NoteContentProblemDetails"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "searchNotes": {
    path: "/api/v1/notes/search"
    method: "GET"
    parameters: {
      "query:q": {
        name: "q"
        in: "query"
        required: true
        schema: string
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["NoteSearchResultList"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
    }
  }
  "updateNote": {
    path: "/api/v1/notes/{id}"
    method: "PATCH"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "base_version": number
      "title": string
      "body": string
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["NoteMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["NoteUpdateProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "deleteNote": {
    path: "/api/v1/notes/{id}"
    method: "DELETE"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "base_content_version": number
      "base_membership_version": number
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["NoteDeletionResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["NoteUpdateProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "moveNote": {
    path: "/api/v1/notes/{id}/move"
    method: "POST"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "base_membership_version": number
      "notebook_id": string
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["NoteMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["NoteUpdateProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "listChallengeCompletionsInRange": {
    path: "/api/v1/challenge-completions"
    method: "GET"
    parameters: {
      "query:from": {
        name: "from"
        in: "query"
        required: true
        schema: string
      }
      "query:to": {
        name: "to"
        in: "query"
        required: true
        schema: string
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["CompletionRangeResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
    }
  }
  "listEventsInRange": {
    path: "/api/v1/events"
    method: "GET"
    parameters: {
      "query:from": {
        name: "from"
        in: "query"
        required: true
        schema: string
      }
      "query:to": {
        name: "to"
        in: "query"
        required: true
        schema: string
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["EventRangeResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
    }
  }
  "createEvent": {
    path: "/api/v1/events"
    method: "POST"
    parameters: Record<string, never>
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "name": string
      "description"?: string | null
      "start_local": string
      "end_local": string
    }
      }
    }
    responses: {
      "201": {
        content: {
          "application/json": components['schemas']["EventMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "getEvent": {
    path: "/api/v1/events/{id}"
    method: "GET"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["EventResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
    }
  }
  "updateEvent": {
    path: "/api/v1/events/{id}"
    method: "PATCH"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "base_version": number
      "name": string
      "description": string | null
      "start_local": string
      "end_local": string
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["EventMutationResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["EventProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
  "deleteEvent": {
    path: "/api/v1/events/{id}"
    method: "DELETE"
    parameters: {
      "path:id": {
        name: "id"
        in: "path"
        required: true
        schema: string
      }
    }
    requestBody: {
      required: true
      content: {
        "application/json": {
      "command_id": string
      "data_epoch": number
      "base_version": number
    }
      }
    }
    responses: {
      "200": {
        content: {
          "application/json": components['schemas']["EventDeletionResult"]
        }
      }
      "401": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "403": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "404": {
        content: {
          "application/json": components['schemas']["ApiError"]
        }
      }
      "409": {
        content: {
          "application/problem+json": components['schemas']["EventProblemDetails"]
        }
      }
      "422": {
        content: {
          "application/json": components['schemas']["ValidationError"]
        }
      }
      "423": {
        content: {
          "application/problem+json": components['schemas']["StateProblemDetails"]
        }
      }
    }
  }
}
