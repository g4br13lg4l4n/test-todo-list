// Package tasks es el servicio de tareas (Go).
//
// Arquitectura (DDD + Clean): internal/domain -> internal/application ->
// internal/ports <- internal/adapters/{http,firestore}. Se implementa en la épica E2.
package tasks
