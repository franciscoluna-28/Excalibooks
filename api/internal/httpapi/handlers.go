package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"log"
	"net/http"
	"strings"

	gonanoid "github.com/matoous/go-nanoid/v2"
	"golang.org/x/image/webp"

	"excalibooks/api/internal/domain"
	"excalibooks/api/internal/store"
)

const (
	pagesPerNotebook   = 200
	maxCreateBodyBytes = 64 << 10
	maxUpdateBodyBytes = 4 << 20
	maxImageBytes      = 20 << 20
	maxImageStateBytes = 4 << 10
)

var emptyScene = json.RawMessage(`{"type":"excalidraw","version":2,"source":"excalibooks","elements":[],"appState":{},"files":{}}`)

type Server struct {
	Unimplemented
	deps Deps
}

func NewServer(deps Deps) *Server {
	return &Server{deps: deps}
}

var _ ServerInterface = (*Server)(nil)

type createNotebookInput struct {
	DisplayName string `json:"display_name" validate:"required,max=255"`
}

type updatePageInput struct {
	Content json.RawMessage `json:"content" validate:"required,jsonobject"`
}

func (s *Server) GetMe(w http.ResponseWriter, r *http.Request) {
	getMe(s.deps, w, r)
}

func getMe(deps Deps, w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, Me{UserId: deps.UserID})
}

func (s *Server) CreateNotebook(w http.ResponseWriter, r *http.Request) {
	createNotebook(s.deps, w, r)
}

func createNotebook(deps Deps, w http.ResponseWriter, r *http.Request) {
	var input createNotebookInput
	if !decodeJSON(w, r, &input, maxCreateBodyBytes) {
		return
	}
	input.DisplayName = strings.TrimSpace(input.DisplayName)
	if err := validate.Struct(input); err != nil {
		writeError(w, http.StatusBadRequest, validationMessage(err))
		return
	}

	notebookID, err := gonanoid.New()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not create notebook")
		return
	}

	var created domain.Notebook
	err = deps.Store.WithTx(r.Context(), func(tx *store.Store) error {
		var err error
		created, err = tx.Notebooks.Create(r.Context(), domain.Notebook{
			ID:          notebookID,
			UserID:      deps.UserID,
			DisplayName: input.DisplayName,
		})
		if err != nil {
			return err
		}

		pages := make([]domain.NotebookPage, pagesPerNotebook)
		for i := range pages {
			pageID, err := gonanoid.New()
			if err != nil {
				return err
			}
			pages[i] = domain.NotebookPage{
				ID:         pageID,
				NotebookID: created.ID,
				PageNumber: i + 1,
				Content:    emptyScene,
			}
		}
		return tx.Pages.BulkCreate(r.Context(), pages)
	})
	if err != nil {
		log.Printf("create notebook: %v", err)
		writeError(w, http.StatusInternalServerError, "could not create notebook")
		return
	}

	writeJSON(w, http.StatusCreated, Notebook{
		NotebookId:  created.ID,
		DisplayName: created.DisplayName,
		CreatedAt:   created.CreatedAt,
		EditedAt:    created.EditedAt,
	})
}

func (s *Server) GetNotebookPage(w http.ResponseWriter, r *http.Request, notebookID string, pageNumber int) {
	getNotebookPage(s.deps, w, r, notebookID, pageNumber)
}

func getNotebookPage(deps Deps, w http.ResponseWriter, r *http.Request, notebookID string, pageNumber int) {
	if err := validate.Var(pageNumber, "gte=1,lte=200"); err != nil {
		writeError(w, http.StatusBadRequest, "page_number must be between 1 and 200")
		return
	}

	page, err := deps.Store.Pages.GetForUser(r.Context(), notebookID, pageNumber, deps.UserID)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "notebook page not found")
		return
	case err != nil:
		log.Printf("get notebook page: %v", err)
		writeError(w, http.StatusInternalServerError, "could not load notebook page")
		return
	}

	var content map[string]any
	if err := json.Unmarshal(page.Content, &content); err != nil {
		log.Printf("decode notebook page content: %v", err)
		writeError(w, http.StatusInternalServerError, "could not load notebook page")
		return
	}

	writeJSON(w, http.StatusOK, NotebookPage{
		NotebookPageId: page.ID,
		PageNumber:     page.PageNumber,
		Content:        content,
		EditedAt:       page.EditedAt,
	})
}

func (s *Server) UploadNotebookImage(w http.ResponseWriter, r *http.Request, notebookID string, pageNumber int) {
	uploadNotebookImage(s.deps, w, r, notebookID, pageNumber)
}

func uploadNotebookImage(deps Deps, w http.ResponseWriter, r *http.Request, notebookID string, pageNumber int) {
	if err := validate.Var(pageNumber, "gte=1,lte=200"); err != nil {
		writeError(w, http.StatusBadRequest, "page_number must be between 1 and 200")
		return
	}

	pageID, err := deps.Store.Pages.GetIDForUser(r.Context(), notebookID, pageNumber, deps.UserID)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "notebook page not found")
		return
	case err != nil:
		log.Printf("resolve notebook page: %v", err)
		writeError(w, http.StatusInternalServerError, "could not load notebook page")
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxImageBytes+(1<<20))
	if err := r.ParseMultipartForm(maxImageBytes); err != nil {
		var maxBytesError *http.MaxBytesError
		if errors.As(err, &maxBytesError) {
			writeError(w, http.StatusRequestEntityTooLarge, "image must be at most 20 MB")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid multipart form")
		return
	}
	defer r.MultipartForm.RemoveAll()

	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "file is required")
		return
	}
	defer file.Close()

	if header.Size > maxImageBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "image must be at most 20 MB")
		return
	}

	data, err := io.ReadAll(io.LimitReader(file, maxImageBytes+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "could not read image")
		return
	}
	if int64(len(data)) > maxImageBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "image must be at most 20 MB")
		return
	}

	contentType, err := validateImage(data)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	imageID, err := gonanoid.New()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not store image")
		return
	}

	key := fmt.Sprintf("%s/%s/%s/%s", deps.UserID, notebookID, pageID, imageID)
	url, err := deps.Storage.Put(r.Context(), key, bytes.NewReader(data), int64(len(data)), contentType)
	if err != nil {
		log.Printf("upload image: %v", err)
		writeError(w, http.StatusBadGateway, "could not store image")
		return
	}

	if _, err := deps.Store.Images.Create(r.Context(), domain.Image{
		ID:             imageID,
		NotebookID:     notebookID,
		NotebookPageID: pageID,
		ContentType:    contentType,
		ByteSize:       int64(len(data)),
		S3Key:          key,
	}); err != nil {
		_ = deps.Storage.Delete(r.Context(), key)
		log.Printf("create image record: %v", err)
		writeError(w, http.StatusInternalServerError, "could not store image")
		return
	}

	writeJSON(w, http.StatusOK, UploadImageResponse{
		ImageId:     imageID,
		Url:         url,
		ContentType: contentType,
		ByteSize:    int64(len(data)),
	})
}

func validateImage(data []byte) (string, error) {
	contentType := http.DetectContentType(data)

	switch contentType {
	case "image/png", "image/jpeg", "image/gif":
		config, _, err := image.DecodeConfig(bytes.NewReader(data))
		if err != nil || config.Width <= 0 || config.Height <= 0 {
			return "", errors.New("invalid image")
		}
		return contentType, nil
	case "image/webp":
		return validateWebP(data)
	default:
		if len(data) >= 12 && string(data[0:4]) == "RIFF" && string(data[8:12]) == "WEBP" {
			return validateWebP(data)
		}
		return "", errors.New("only PNG, JPEG, GIF, and WebP images are supported")
	}
}

func validateWebP(data []byte) (string, error) {
	config, err := webp.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width <= 0 || config.Height <= 0 {
		return "", errors.New("invalid image")
	}
	return "image/webp", nil
}

func (s *Server) UpdateNotebookPage(w http.ResponseWriter, r *http.Request, notebookID string, pageNumber int) {
	updateNotebookPage(s.deps, w, r, notebookID, pageNumber)
}

func updateNotebookPage(deps Deps, w http.ResponseWriter, r *http.Request, notebookID string, pageNumber int) {
	var input updatePageInput
	if !decodeJSON(w, r, &input, maxUpdateBodyBytes) {
		return
	}
	if err := validate.Struct(input); err != nil {
		writeError(w, http.StatusBadRequest, validationMessage(err))
		return
	}
	if err := validate.Var(pageNumber, "gte=1,lte=200"); err != nil {
		writeError(w, http.StatusBadRequest, "page_number must be between 1 and 200")
		return
	}

	pageID, err := deps.Store.Pages.GetIDForUser(r.Context(), notebookID, pageNumber, deps.UserID)
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "notebook page not found")
		return
	case err != nil:
		log.Printf("resolve notebook page: %v", err)
		writeError(w, http.StatusInternalServerError, "could not load notebook page")
		return
	}

	var page domain.NotebookPage
	err = deps.Store.WithTx(r.Context(), func(tx *store.Store) error {
		var updateErr error
		page, updateErr = tx.Pages.UpdateContentByID(r.Context(), pageID, input.Content)
		if updateErr != nil {
			return updateErr
		}
		return tx.Notebooks.TouchEditedAt(r.Context(), notebookID)
	})

	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "notebook page not found")
		return
	case err != nil:
		log.Printf("update notebook page: %v", err)
		writeError(w, http.StatusInternalServerError, "could not update notebook page")
		return
	}

	writeJSON(w, http.StatusOK, PageMeta{
		NotebookPageId: page.ID,
		PageNumber:     page.PageNumber,
		EditedAt:       page.EditedAt,
	})
}

func (s *Server) UpdateNotebookImageState(w http.ResponseWriter, r *http.Request, notebookID string, pageNumber int, imageID string) {
	updateNotebookImageState(s.deps, w, r, notebookID, pageNumber, imageID)
}

func updateNotebookImageState(deps Deps, w http.ResponseWriter, r *http.Request, notebookID string, pageNumber int, imageID string) {
	if err := validate.Var(pageNumber, "gte=1,lte=200"); err != nil {
		writeError(w, http.StatusBadRequest, "page_number must be between 1 and 200")
		return
	}

	if _, err := deps.Store.Pages.GetIDForUser(r.Context(), notebookID, pageNumber, deps.UserID); err != nil {
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "notebook page not found")
			return
		default:
			log.Printf("resolve notebook page: %v", err)
			writeError(w, http.StatusInternalServerError, "could not load notebook page")
			return
		}
	}

	var input UpdateImageStateRequest
	if !decodeJSON(w, r, &input, maxImageStateBytes) {
		return
	}

	if err := deps.Store.Images.SetDeletedForUser(r.Context(), imageID, notebookID, pageNumber, deps.UserID, input.Deleted); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "image not found")
			return
		}
		log.Printf("update image state: %v", err)
		writeError(w, http.StatusInternalServerError, "could not update image")
		return
	}

	w.WriteHeader(http.StatusNoContent)
}
