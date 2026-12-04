import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ImagePreviewDialog, ThumbnailAnnotationOverlay } from "./ImagePreview";
import { getImageAnnotationState } from "../../api/tauri";
import type { AnnotationObject, DatasetImage } from "../../types/domain";

vi.mock("../../api/tauri", () => ({ getImageAnnotationState: vi.fn() }));

const image: DatasetImage = {
  id: "one", fileName: "one.jpg", width: 640, height: 480, split: "train",
  status: "completed", qaStatus: "", reviewNote: null, tags: [],
};
const box: AnnotationObject = {
  id: "box", classId: 1, label: "car", type: "bbox",
  bbox: { x: 10, y: 20, width: 30, height: 40 }, attributes: {},
};
const circle: AnnotationObject = {
  id: "circle", classId: 2, label: "ring", type: "circle",
  points: [{ x: 120, y: 90 }, { x: 156, y: 117 }], attributes: {},
};

describe("project image previews", () => {
  it("renders supported thumbnail annotations", () => {
    render(<ThumbnailAnnotationOverlay image={image} objects={[box, circle]} />);
    expect(screen.getByLabelText("one.jpg 标注框 car")).toHaveAttribute("width", "30");
    expect(screen.getByLabelText("one.jpg 圆标注 ring")).toHaveAttribute("r", "45");
  });

  it("toggles a class in the preview and closes on Escape", async () => {
    const onClose = vi.fn();
    vi.mocked(getImageAnnotationState).mockResolvedValue({
      imageId: image.id, revision: null, objects: [box], status: image.status, verified: false, updatedAt: null,
    });
    render(<ImagePreviewDialog projectId="project" image={image} imageUrl={undefined} images={[image]} imageUrls={{}} onAnnotate={vi.fn()} onClose={onClose} onSelectImage={vi.fn()} />);
    expect(await screen.findByLabelText("one.jpg 标注框 car")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /car 1/ }));
    expect(screen.queryByLabelText("one.jpg 标注框 car")).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shows a class resolution error in place of an empty annotation notice", async () => {
    vi.mocked(getImageAnnotationState).mockResolvedValue({
      imageId: image.id, revision: null, objects: [], status: "源标签解析失败，类号 1 未定义", verified: false, updatedAt: null,
    });
    render(<ImagePreviewDialog projectId="project" image={image} imageUrl={undefined} images={[image]} imageUrls={{}} onAnnotate={vi.fn()} onClose={vi.fn()} onSelectImage={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("类号 1 未定义");
    expect(screen.queryByText("当前图片没有可见标注对象。")).not.toBeInTheDocument();
  });

  it("uses the saved circle for the count, object list, label and class toggle", async () => {
    vi.mocked(getImageAnnotationState).mockResolvedValueOnce({
      imageId: image.id, revision: "saved", objects: [circle], status: image.status, updatedAt: null,
    });
    const { container } = render(<ImagePreviewDialog projectId="project" image={image} imageUrl="image.png"
      images={[image]} imageUrls={{}} onAnnotate={vi.fn()} onClose={vi.fn()} onSelectImage={vi.fn()} />);
    const geometry = await screen.findByLabelText("one.jpg 圆标注 ring");
    expect(geometry).toHaveAttribute("cx", "120");
    expect(geometry).toHaveAttribute("cy", "90");
    expect(geometry).toHaveAttribute("r", "45");
    expect(container.querySelector(".preview-object-heading span")).toHaveTextContent("1");
    expect(container.querySelector(".preview-annotation-labels")).toHaveTextContent("ring");
    expect(screen.getByRole("button", { name: "ring 圆" })).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "ring 1" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByLabelText("one.jpg 圆标注 ring")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByLabelText("one.jpg 圆标注 ring")).toHaveAttribute("r", "45");
  });

  it("identifies classification labels and geometry that cannot be drawn", async () => {
    const badLine: AnnotationObject = { id: "line", type: "line", classId: 3, label: "bad-line", points: [], attributes: {} };
    const classification: AnnotationObject = { id: "class", type: "classification", classId: 4, label: "scene", attributes: {} };
    vi.mocked(getImageAnnotationState).mockResolvedValueOnce({
      imageId: image.id, revision: "saved", objects: [badLine, classification], status: image.status, updatedAt: null,
    });
    render(<ImagePreviewDialog projectId="project" image={image} imageUrl="image.png"
      images={[image]} imageUrls={{}} onAnnotate={vi.fn()} onClose={vi.fn()} onSelectImage={vi.fn()} />);
    expect(await screen.findByText("无法绘制的标注：bad-line（线）")).toBeVisible();
    expect(screen.getByText("图像级分类（无几何叠加）：scene")).toBeVisible();
    expect(screen.queryByText("当前图片没有可见标注对象。")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("one.jpg 标注预览")).not.toBeInTheDocument();
  });
});
