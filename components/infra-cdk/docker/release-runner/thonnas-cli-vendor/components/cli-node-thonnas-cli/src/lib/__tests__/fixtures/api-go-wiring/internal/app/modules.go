package app

import (
	"example/internal/modules/tm-user"
)

func RegisterModules() {
	_ = tmuser.Module
}

