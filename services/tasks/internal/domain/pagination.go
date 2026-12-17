package domain

import "time"

// Límites de la paginación de la lista de tareas (contrato tasks.yaml,
// parámetro limit).
const (
	DefaultPageLimit = 20
	MaxPageLimit     = 100
)

// Cursor es una posición en la lista (createdAt descendente, desempate por id
// descendente): la de la última tarea entregada. La página siguiente empieza
// estrictamente después de ella. No lleva el usuario: la consulta siempre se
// acota al userId del JWT.
type Cursor struct {
	CreatedAt time.Time
	ID        string
}
