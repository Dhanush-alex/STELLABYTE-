# STELLABYE Y1 Security Specification

## Phase 1 & 2: Relationship Mapping & Data Invariants
1. **Master Ownership**: Every document lives under `/users/{userId}`. Only the authenticated, email-verified user whose `request.auth.uid == userId` may read, list, create, update, or delete their own documents.
2. **PII Isolation**: No email, phone number, or home address fields are stored anywhere in Firestore.
3. **Subcollection Master Gate**: A message under `/users/{userId}/conversations/{conversationId}/messages/{messageId}` cannot be created, updated, or deleted unless the parent conversation document exists and has `ownerId == request.auth.uid`.
4. **Immutable Fields**: `ownerId`, `createdAt`, and `conversationId` cannot change after creation.
5. **Temporal Integrity**: `createdAt` must equal `request.time` on creation, and `updatedAt` must equal `request.time` on creation and update.
6. **Strict Schema & Bounds**: Unknown shadow fields are rejected via `hasOnly()`. All strings enforce `.size()` bounds matching `firebase-blueprint.json`, and all IDs match `^[a-zA-Z0-9_\-]+$` (max 128 chars).

## The "Dirty Dozen" Adversarial Payloads
1. **Cross-user read**: Authenticated user B tries `get /users/userA/conversations/conv_1` -> DENIED.
2. **Cross-user list**: Authenticated user B tries `list /users/userA/prompts` -> DENIED.
3. **Unverified email write**: Signed-in user with `email_verified: false` tries `create /users/userA` -> DENIED.
4. **Identity spoofing**: User A tries `create /users/userA/conversations/conv_1` with `ownerId: "userB"` -> DENIED.
5. **Shadow field injection**: User A tries `create /users/userA/prompts/p_1` adding `isAdmin: true` -> DENIED.
6. **Timestamp spoofing**: User A tries `create /users/userA/conversations/conv_1` with client `createdAt` instead of `request.time` -> DENIED.
7. **ID poisoning**: User A tries `create /users/userA/conversations/bad id!!` -> DENIED.
8. **Oversized system prompt**: User A tries `update /users/userA/conversations/conv_1` with `systemPrompt` length 8001 -> DENIED.
9. **Value poisoning on update**: User A tries `update /users/userA/conversations/conv_1` setting `pinned: "yes"` (non-boolean) -> DENIED.
10. **Immutable field mutation**: User A tries `update /users/userA/conversations/conv_1` modifying `ownerId` or `createdAt` -> DENIED.
11. **Orphaned message write**: User A tries `create /users/userA/conversations/missing_conv/messages/msg_1` -> DENIED by parent `exists()`/`get()` Master Gate.
12. **Message role spoofing / edit**: User A tries `create` with `role: "system"` or `update` mutating message `conversationId` -> DENIED.
