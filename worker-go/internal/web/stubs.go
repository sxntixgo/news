package web

// Route groups not ported yet.
func (s *Server) articleRoutes(a func(string, string, int, func(*ctx)))  {}
func (s *Server) feedRoutes(a func(string, string, int, func(*ctx)))     {}
func (s *Server) settingsRoutes(a func(string, string, int, func(*ctx))) {}
func (s *Server) adminRoutes(a func(string, string, int, func(*ctx)))    {}
