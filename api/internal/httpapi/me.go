package httpapi

import "net/http"

func (s *Server) GetMe(w http.ResponseWriter, r *http.Request) {
	getMe(s.deps, w, r)
}

func getMe(deps Deps, w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, Me{UserId: deps.UserID})
}
