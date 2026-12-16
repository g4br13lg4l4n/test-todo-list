// Package tasks es el servicio de tareas (Go).
//
// Arquitectura (DDD + Clean): internal/domain -> internal/application ->
// internal/ports <- internal/adapters/{http,firestore,auth}. El punto de
// entrada es cmd/tasks; ver README.md.
package tasks
