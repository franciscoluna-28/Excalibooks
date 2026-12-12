package httpapi

type Server struct {
	Unimplemented
	deps Deps
}

func NewServer(deps Deps) *Server {
	return &Server{deps: deps}
}

var _ ServerInterface = (*Server)(nil)
